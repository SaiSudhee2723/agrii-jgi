"""
Two-Stage Soil-Only Domain Gatekeeper (`validate_soil_image`).

Prevents non-soil photos (selfies/portraits, computer screens/screenshots, indoor rooms,
buildings, vehicles, animals, food, documents, blue sky, or dense green foliage) from
passing optical quality checks or triggering npk_model.onnx inference.

Stage A: Pretrained ImageNet MobileNetV2 ONNX top-5 visual domain classification
         (cached in backend/app/models/imagenet_mobilenetv2.onnx).
Stage B: OpenCV HSV/LAB soil chromaticity, green canopy ratio, white/blue UI ratio,
         Laplacian granular micro-texture, local patch entropy, and Hough straight-line
         / axis-aligned UI geometry verification.
"""

import os
import io
import json
import logging
import threading
from typing import Dict, Any, List, Tuple, Optional
import numpy as np
from PIL import Image

try:
    import cv2
    OPENCV_AVAILABLE = True
except ImportError:
    cv2 = None
    OPENCV_AVAILABLE = False

try:
    import onnxruntime as ort
    ORT_AVAILABLE = True
except ImportError:
    ort = None
    ORT_AVAILABLE = False

logger = logging.getLogger("geosense.soil_validator")

MODELS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "models")
IMAGENET_MODEL_PATH = os.path.join(MODELS_DIR, "imagenet_mobilenetv2.onnx")
IMAGENET_LABELS_PATH = os.path.join(MODELS_DIR, "imagenet_labels.json")
ULTRAFACE_MODEL_PATH = os.path.join(MODELS_DIR, "ultraface_rfb_320.onnx")
HAARCASCADE_LOCAL_DIR = os.path.join(MODELS_DIR, "haarcascades")

IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

# Non-soil ImageNet keyword groups -> clean domain category
NON_SOIL_DOMAIN_KEYWORDS: List[Tuple[str, Tuple[str, ...]]] = [
    (
        "person / portrait",
        (
            "groom", "scuba diver", "person", "bikini", "maillot", "jersey", "t-shirt",
            "sweatshirt", "suit", "windshield", "sunglasses", "sunglass", "wig", "mask",
            "lipstick", "face powder", "bow tie", "neck brace", "stethoscope", "lab coat",
            "trench coat", "jean", "sock", "running shoe", "sandal", "cowboy hat", "sombrero",
            "graduation cap", "shower cap", "swimsuit", "cardigan", "poncho", "kimono",
        ),
    ),
    (
        "screen / electronics / document",
        (
            "monitor", "screen", "desktop computer", "laptop", "notebook", "web site",
            "website", "menu", "crossword", "book jacket", "comic book", "envelope",
            "binder", "keyboard", "space bar", "mouse", "cellular telephone", "ipod",
            "remote control", "television", "scoreboard", "digital clock", "analog clock",
            "oscilloscope", "calculator", "printer", "photocopier", "typewriter", "tablet",
            "hand-held computer", "cassette", "cd player", "loudspeaker", "microphone",
            "modem", "hard disc", "router", "wallet", "sunglasses",
        ),
    ),
    (
        "vehicle / machinery",
        (
            "car", "sedan", "convertible", "jeep", "minivan", "pickup", "truck", "trailer",
            "bus", "trolleybus", "cab", "taxi", "ambulance", "police van", "racer",
            "sports car", "motorcycle", "moped", "scooter", "bicycle", "airplane",
            "airliner", "warplane", "boat", "ship", "liner", "train", "locomotive",
            "tractor", "harvester", "forklift", "snowplow", "wheelbarrow",
        ),
    ),
    (
        "animal / wildlife",
        (
            "dog", "retriever", "terrier", "spaniel", "poodle", "pug", "husky", "beagle",
            "chihuahua", "collie", "shepherd", "bulldog", "cat", "tabby", "persian",
            "siamese", "tiger", "lion", "leopard", "cheetah", "bear", "horse", "zebra",
            "cow", "ox", "sheep", "ram", "goat", "pig", "hog", "bird", "eagle", "owl",
            "chicken", "hen", "cock", "duck", "goose", "peacock", "parrot", "fish",
            "goldfish", "shark", "whale", "dolphin", "snake", "lizard", "frog", "turtle",
            "monkey", "gorilla", "chimpanzee", "rabbit", "hare", "squirrel", "elephant",
        ),
    ),
    (
        "indoor room / furniture",
        (
            "sofa", "couch", "chair", "rocking chair", "barber chair", "table", "desk",
            "bed", "wardrobe", "bookcase", "cabinet", "china cabinet", "lamp", "lampshade",
            "pillow", "quilt", "curtain", "window shade", "toilet", "bathtub", "sink",
            "refrigerator", "microwave", "oven", "stove", "washer", "dishwasher",
            "sliding door", "shoji", "rug", "doormat", "radiator", "wardrobe", "closet",
            "wall", "window screen", "switch", "electric switch", "banister", "bookshop",
            "dining table", "pool table", "billiard table", "studio couch", "four-poster",
        ),
    ),
    (
        "food / drink / tableware",
        (
            "pizza", "burger", "cheeseburger", "hotdog", "sandwich", "carbonara", "plate",
            "cup", "mug", "espresso", "coffee", "wine", "beer", "bottle", "cake",
            "ice cream", "chocolate", "bread", "loaf", "bagel", "pretzel", "banana",
            "apple", "orange", "lemon", "strawberry", "pineapple", "broccoli",
            "cauliflower", "cucumber", "bell pepper", "bowl", "ladle", "frying pan",
            "wok", "teapot", "pitcher", "goblet",
        ),
    ),
    (
        "building / street / architecture",
        (
            "castle", "palace", "church", "mosque", "monastery", "library", "barn",
            "greenhouse", "cinema", "restaurant", "shop", "bakery", "bookshop",
            "street sign", "traffic light", "bridge", "viaduct", "pier", "lighthouse",
            "tower", "skyscraper", "fountain", "patio", "picket fence", "brick",
        ),
    ),
    (
        "dense foliage / flower",
        (
            "daisy", "rose", "sunflower", "tulip", "orchid", "lotus", "bouquet",
            "vase", "flowerpot", "cabbage", "head cabbage", "artichoke", "corn",
            "ear", "acorn",
        ),
    ),
]

DOMAIN_LABELS_I18N: Dict[str, Dict[str, str]] = {
    "en": {
        "person / portrait": "Person / Human Face",
        "screen / electronics / document": "Computer Screen / UI / Electronics",
        "vehicle / machinery": "Vehicle / Machinery",
        "animal / wildlife": "Animal / Wildlife",
        "indoor room / furniture": "Indoor Room / Wall / Door / Furniture",
        "food / drink / tableware": "Food / Drink / Tableware",
        "building / street / architecture": "Building / Wall / Architecture",
        "dense foliage / flower": "Dense Foliage / Flower",
        "green foliage": "Dense Green Foliage / Leaf Canopy",
        "screen or document": "Screen, Document, or Artificial UI",
        "sky or blue background": "Blue Wall / Sky / Non-Soil Background",
        "smooth or blurry surface": "Smooth Wall / Door / Skin / Blurry Surface",
        "non-soil color": "Non-Soil Surface / Artificial Colors",
        "blank or corrupted": "Blank, Pitch-Black, or Corrupted Image",
    },
    "hi": {
        "person / portrait": "व्यक्ति / सेल्फी पोर्ट्रेट",
        "screen / electronics / document": "कंप्यूटर स्क्रीन / मोबाइल UI / इलेक्ट्रॉनिक्स",
        "vehicle / machinery": "वाहन / मशीनरी",
        "animal / wildlife": "पशु / जीव-जंतु",
        "indoor room / furniture": "कमरा / फर्नीचर",
        "food / drink / tableware": "भोजन / बर्तन",
        "building / street / architecture": "भवन / सड़क / इमारत",
        "dense foliage / flower": "घनी पत्तियां / फूल",
        "green foliage": "घनी हरी पत्तियां / फसल कैनोपी",
        "screen or document": "स्क्रीन, दस्तावेज़ या कृत्रिम UI",
        "sky or blue background": "नीला आसमान / गैर-मिट्टी पृष्ठभूमि",
        "smooth or blurry surface": "समतल दीवार / धुंधली या अस्पष्ट सतह",
        "non-soil color": "गैर-मिट्टी सतह / कृत्रिम रंग",
        "blank or corrupted": "खाली, बहुत अंधेरी या खराब छवि",
    },
    "kn": {
        "person / portrait": "ವ್ಯಕ್ತಿ / ಸೆಲ್ಫಿ ಭಾವಚಿತ್ರ",
        "screen / electronics / document": "ಕಂಪ್ಯೂಟರ್ ಪರದೆ / UI / ಎಲೆಕ್ಟ್ರಾನಿಕ್ಸ್",
        "vehicle / machinery": "ವಾಹನ / ಯಂತ್ರೋಪಕರಣ",
        "animal / wildlife": "ಪ್ರಾಣಿ / ವನ್ಯಜೀವಿ",
        "indoor room / furniture": "ಒಳಾಂಗಣ ಕೊಠಡಿ / ಪೀಠೋಪಕರಣ",
        "food / drink / tableware": "ಆಹಾರ / ಪಾನೀಯ / ಪಾತ್ರೆ",
        "building / street / architecture": "ಕಟ್ಟಡ / ರಸ್ತೆ / ವಾಸ್ತುಶಿಲ್ಪ",
        "dense foliage / flower": "ದಟ್ಟ ಎಲೆಗಳು / ಹೂವು",
        "green foliage": "ದಟ್ಟ ಹಸಿರು ಎಲೆಗಳು / ಸಸ್ಯದ ಮೇಲ್ಭಾಗ",
        "screen or document": "ಪರದೆ, ದಾಖಲೆ ಅಥವಾ ಕೃತಕ UI",
        "sky or blue background": "ನೀಲಿ ಆಕಾಶ / ಮಣ್ಣಲ್ಲದ ಹಿನ್ನೆಲೆ",
        "smooth or blurry surface": "ಸಮತಟ್ಟಾದ ಗೋಡೆ / ಮಸುಕಾದ ಮೇಲ್ಮೈ",
        "non-soil color": "ಮಣ್ಣಲ್ಲದ ಮೇಲ್ಮೈ / ಕೃತಕ ಬಣ್ಣಗಳು",
        "blank or corrupted": "ಖಾಲಿ, ಕತ್ತಲಾದ ಅಥವಾ ಹಾನಿಗೊಳಗಾದ ಚಿತ್ರ",
    },
    "mr": {
        "person / portrait": "व्यक्ती / सेल्फी पोर्ट्रेट",
        "screen / electronics / document": "संगणक स्क्रीन / मोबाईल UI / इलेक्ट्रॉनिक्स",
        "vehicle / machinery": "वाहन / यंत्रसामग्री",
        "animal / wildlife": "प्राणी / वन्यजीव",
        "indoor room / furniture": "खोली / फर्निचर",
        "food / drink / tableware": "अन्न / भांडी",
        "building / street / architecture": "इमारत / रस्ता / बांधकाम",
        "dense foliage / flower": "दाट पाने / फूल",
        "green foliage": "दाट हिरवी पाने / पिकाचे छत्र",
        "screen or document": "स्क्रीन, दस्तऐवज किंवा कृत्रिम UI",
        "sky or blue background": "निळे आकाश / माती नसलेली पार्श्वभूमी",
        "smooth or blurry surface": "सपाट भिंत / धूसर किंवा अस्पष्ट पृष्ठभाग",
        "non-soil color": "माती नसलेला पृष्ठभाग / कृत्रिम रंग",
        "blank or corrupted": "रिकामी, अतिशय गडद किंवा खराब प्रतिमा",
    },
}


def _localize_domain(domain_key: str, lang: str, raw_label: str = "") -> str:
    eff = lang if lang in DOMAIN_LABELS_I18N else "en"
    base = DOMAIN_LABELS_I18N[eff].get(domain_key, DOMAIN_LABELS_I18N["en"].get(domain_key, domain_key))
    if raw_label:
        return f"{base} ({raw_label})"
    return base


def _rejection_reason(kind: str, subject: str, lang: str) -> str:
    eff = lang if lang in ("en", "hi", "kn", "mr") else "en"
    if eff == "hi":
        if kind == "foliage":
            return (
                f"अपलोड की गई छवि में मुख्य रूप से {subject} दिखाई दे रहा है, खुली कृषि मिट्टी नहीं। "
                "NPK विश्लेषण के लिए केवल खुली मिट्टी की स्पष्ट नज़दीकी फ़ोटो अपलोड करें (पत्ती रोग जांच के लिए रोग स्कैनर का उपयोग करें)।"
            )
        if kind == "blur_smooth":
            return (
                f"यह छवि {subject} जैसी लगती है और इसमें मिट्टी के दानेदार कण व प्राकृतिक बनावट स्पष्ट नहीं है। "
                "कृपया अच्छी रोशनी में खुली कृषि मिट्टी की नज़दीकी और स्पष्ट फ़ोटो लें।"
            )
        return (
            f"यह फ़ोटो कृषि मिट्टी की नहीं है — इसमें '{subject}' पहचाना गया है। "
            "सटीक मिट्टी गुणवत्ता और NPK अनुमान के लिए कृपया सीधे खुली खेत की मिट्टी की नज़दीकी फ़ोटो लें या अपलोड करें।"
        )
    if eff == "kn":
        if kind == "foliage":
            return (
                f"ಅಪ್‌ಲೋಡ್ ಮಾಡಿದ ಚಿತ್ರದಲ್ಲಿ ಮುಖ್ಯವಾಗಿ {subject} ಕಂಡುಬಂದಿದೆ, ಬರಿದಾದ ಕೃಷಿ ಮಣ್ಣಲ್ಲ. "
                "NPK ವಿಶ್ಲೇಷಣೆಗಾಗಿ ದಯವಿಟ್ಟು ಬರಿದಾದ ಮಣ್ಣಿನ ಹತ್ತಿರದ ಸ್ಪಷ್ಟ ಫೋಟೋವನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಿ (ಎಲೆಗಳ ರೋಗ ಪರೀಕ್ಷೆಗೆ ರೋಗ ಸ್ಕ್ಯಾನರ್ ಬಳಸಿ)."
            )
        if kind == "blur_smooth":
            return (
                f"ಈ ಚಿತ್ರವು {subject} ನಂತೆ ಕಾಣುತ್ತಿದೆ ಮತ್ತು ಮಣ್ಣಿನ ನೈಸರ್ಗಿಕ ಕಣ ರಚನೆ ಸ್ಪಷ್ಟವಾಗಿಲ್ಲ. "
                "ದಯವಿಟ್ಟು ಸರಿಯಾದ ಬೆಳಕಿನಲ್ಲಿ ಬರಿದಾದ ಕೃಷಿ ಮಣ್ಣಿನ ಹತ್ತಿರದ ಫೋಟೋ ತೆಗೆಯಿರಿ."
            )
        return (
            f"ಈ ಫೋಟೋ ಕೃಷಿ ಮಣ್ಣಲ್ಲ — ಚಿತ್ರದಲ್ಲಿ '{subject}' ಗುರುತಿಸಲಾಗಿದೆ. "
            "ನಿಖರ ಮಣ್ಣಿನ ಗುಣಮಟ್ಟ ಮತ್ತು NPK ಅಂದಾಜಿಗಾಗಿ ದಯವಿಟ್ಟು ನೇರವಾಗಿ ಕೃಷಿ ಮಣ್ಣಿನ ಹತ್ತಿರದ ಫೋಟೋವನ್ನು ಸೆರೆಹಿಡಿಯಿರಿ ಅಥವಾ ಅಪ್‌ಲೋಡ್ ಮಾಡಿ."
        )
    if eff == "mr":
        if kind == "foliage":
            return (
                f"अपलोड केलेल्या फोटोमध्ये प्रामुख्याने {subject} दिसत आहे, उघडी शेतातील माती नाही. "
                "माती NPK विश्लेषणासाठी फक्त उघड्या मातीचा जवळून स्पष्ट फोटो अपलोड करा (पानांवरील रोगासाठी रोग निदान स्कॅनर वापरा)."
            )
        if kind == "blur_smooth":
            return (
                f"हा फोटो {subject} सारखा दिसतो आणि त्यात मातीचे नैसर्गिक कण व पोत स्पष्ट नाहीत. "
                "कृपया पुरेशा प्रकाशात शेतातील उघड्या मातीचा जवळून स्पष्ट फोटो घ्या."
            )
        return (
            f"हा फोटो शेतातील मातीचा नाही — या प्रतिमेत '{subject}' आढळले आहे. "
            "अचूक माती परीक्षण आणि NPK अंदाजासाठी कृपया थेट शेतातील उघड्या मातीचा जवळून फोटो घ्या किंवा अपलोड करा."
        )
    if kind == "foliage":
        return (
            f"Uploaded photo is dominated by {subject} rather than bare agricultural soil. "
            "Please capture or upload a close-up photo of bare soil for NPK analysis (use the Infection & Disease Scanner for leaf photos)."
        )
    if kind == "blur_smooth":
        return (
            f"Image resembles a {subject} and lacks natural granular soil micro-texture. "
            "Please capture a sharp close-up photo of bare agricultural soil in natural daylight."
        )
    return (
        f"Uploaded photo is not agricultural soil — detected '{subject}'. "
        "Please capture or upload a close-up photo of bare agricultural soil."
    )


class SoilGatekeeper:
    _session: Optional[Any] = None
    _labels: Optional[List[str]] = None
    _face_session: Optional[Any] = None
    _haar_cascades: Optional[Dict[str, Any]] = None
    _lock = threading.Lock()

    @classmethod
    def _load_face_onnx(cls) -> Optional[Any]:
        if not ORT_AVAILABLE or not os.path.exists(ULTRAFACE_MODEL_PATH):
            return None
        if cls._face_session is None:
            with cls._lock:
                if cls._face_session is None:
                    try:
                        so = ort.SessionOptions()
                        so.log_severity_level = 3
                        cls._face_session = ort.InferenceSession(
                            ULTRAFACE_MODEL_PATH, sess_options=so, providers=["CPUExecutionProvider"]
                        )
                        logger.info("Loaded UltraFace ONNX face detector for soil gatekeeper.")
                    except Exception as exc:
                        logger.warning(f"Could not load UltraFace ONNX: {exc}")
        return cls._face_session

    @classmethod
    def _load_haar_cascades(cls) -> Dict[str, Any]:
        if not OPENCV_AVAILABLE or not hasattr(cv2, "CascadeClassifier"):
            return {}
        if cls._haar_cascades is not None:
            return cls._haar_cascades
        with cls._lock:
            if cls._haar_cascades is None:
                loaded: Dict[str, Any] = {}
                names = [
                    ("frontal_face", "haarcascade_frontalface_default.xml"),
                    ("profile_face", "haarcascade_profileface.xml"),
                    ("upper_body", "haarcascade_upperbody.xml"),
                ]
                cv2_dir = getattr(getattr(cv2, "data", None), "haarcascades", "") or ""
                for key, fname in names:
                    p1 = os.path.join(cv2_dir, fname) if cv2_dir else ""
                    p2 = os.path.join(HAARCASCADE_LOCAL_DIR, fname)
                    path = p1 if (p1 and os.path.exists(p1)) else (p2 if os.path.exists(p2) else "")
                    if path:
                        cas = cv2.CascadeClassifier(path)
                        if not cas.empty():
                            loaded[key] = cas
                cls._haar_cascades = loaded
        return cls._haar_cascades

    @classmethod
    def _detect_human_face(cls, img_rgb: np.ndarray) -> Tuple[bool, str]:
        # 1. UltraFace ONNX deep face detector (works even without cv2.CascadeClassifier)
        face_sess = cls._load_face_onnx()
        if face_sess is not None:
            if OPENCV_AVAILABLE:
                rfb_img = cv2.resize(img_rgb, (320, 240), interpolation=cv2.INTER_AREA)
            else:
                rfb_img = np.array(Image.fromarray(img_rgb).resize((320, 240)))
            x = (rfb_img.astype(np.float32) - 127.0) / 128.0
            x = np.transpose(x, (2, 0, 1))[None, ...].astype(np.float32)
            in_name = face_sess.get_inputs()[0].name
            scores, boxes = face_sess.run(None, {in_name: x})
            face_probs = scores[0, :, 1]
            best_idx = int(np.argmax(face_probs))
            best_prob = float(face_probs[best_idx])
            if best_prob >= 0.72:
                b = boxes[0, best_idx]
                area = max(0.0, float(b[2] - b[0])) * max(0.0, float(b[3] - b[1]))
                if area >= 0.012:
                    return True, f"ultraface ({best_prob:.2f})"

        # 2. OpenCV Haar Cascades (when cv2.CascadeClassifier is available)
        cascades = cls._load_haar_cascades()
        if not cascades:
            return False, ""

        h, w = img_rgb.shape[:2]
        scale = 480.0 / max(h, w) if max(h, w) > 480 else 1.0
        resized = cv2.resize(img_rgb, (max(64, int(w * scale)), max(64, int(h * scale))), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(resized, cv2.COLOR_RGB2GRAY)
        gray_eq = cv2.equalizeHist(gray)
        img_area = float(gray.shape[0] * gray.shape[1])

        if "frontal_face" in cascades:
            faces = cascades["frontal_face"].detectMultiScale(gray_eq, scaleFactor=1.1, minNeighbors=4, minSize=(28, 28))
            for (_, _, fw, fh) in faces:
                if (fw * fh) / img_area >= 0.015:
                    return True, "frontal_face"

        if "profile_face" in cascades:
            for g in (gray_eq, cv2.flip(gray_eq, 1)):
                profs = cascades["profile_face"].detectMultiScale(g, scaleFactor=1.1, minNeighbors=4, minSize=(28, 28))
                for (_, _, fw, fh) in profs:
                    if (fw * fh) / img_area >= 0.015:
                        return True, "profile_face"

        if "upper_body" in cascades:
            bodies = cascades["upper_body"].detectMultiScale(gray_eq, scaleFactor=1.1, minNeighbors=4, minSize=(48, 48))
            for (_, _, bw, bh) in bodies:
                if (bw * bh) / img_area >= 0.05:
                    return True, "upper_body"

        return False, ""

    @classmethod
    def _load_classifier(cls) -> Tuple[Optional[Any], Optional[List[str]]]:
        if not ORT_AVAILABLE:
            return None, None
        if cls._session is not None and cls._labels is not None:
            return cls._session, cls._labels
        if not (os.path.exists(IMAGENET_MODEL_PATH) and os.path.exists(IMAGENET_LABELS_PATH)):
            return None, None
        with cls._lock:
            if cls._session is None:
                try:
                    cls._session = ort.InferenceSession(
                        IMAGENET_MODEL_PATH, providers=["CPUExecutionProvider"]
                    )
                    with open(IMAGENET_LABELS_PATH, "r", encoding="utf-8") as f:
                        cls._labels = json.load(f)
                    logger.info("Loaded ImageNet MobileNetV2 ONNX soil gatekeeper classifier.")
                except Exception as exc:
                    logger.warning(f"Could not load ImageNet soil gatekeeper ONNX: {exc}")
                    cls._session = None
                    cls._labels = None
        return cls._session, cls._labels

    @classmethod
    def _stage_a_classify(cls, img_rgb: np.ndarray) -> Tuple[Optional[str], Optional[str], List[Dict[str, Any]]]:
        """
        Runs MobileNetV2 ImageNet top-5 classification.
        Returns (matched_domain_key, matched_raw_label, top5_list)
        """
        session, labels = cls._load_classifier()
        if session is None or not labels:
            return None, None, []

        if OPENCV_AVAILABLE:
            resized = cv2.resize(img_rgb, (224, 224), interpolation=cv2.INTER_AREA)
        else:
            resized = np.array(Image.fromarray(img_rgb).resize((224, 224)))

        x = resized.astype(np.float32) / 255.0
        x = (x - IMAGENET_MEAN) / IMAGENET_STD
        x = np.transpose(x, (2, 0, 1))[None, ...].astype(np.float32)

        input_name = session.get_inputs()[0].name
        logits = session.run(None, {input_name: x})[0][0]
        logits = logits - np.max(logits)
        probs = np.exp(logits) / (np.sum(np.exp(logits)) + 1e-8)

        top_idx = np.argsort(probs)[::-1][:5]
        top5: List[Dict[str, Any]] = []
        for idx in top_idx:
            lbl = labels[int(idx)] if int(idx) < len(labels) else f"class_{idx}"
            top5.append({"label": lbl, "prob": round(float(probs[int(idx)]), 4)})

        # Check top-1 or accumulated domain probability
        domain_scores: Dict[str, Tuple[float, str]] = {}
        for item in top5:
            lbl_low = item["label"].lower()
            p = item["prob"]
            for domain_key, kw_tuple in NON_SOIL_DOMAIN_KEYWORDS:
                if any(kw in lbl_low for kw in kw_tuple):
                    prev_p, prev_lbl = domain_scores.get(domain_key, (0.0, item["label"]))
                    domain_scores[domain_key] = (prev_p + p, prev_lbl)

        if top5:
            top1_lbl = top5[0]["label"].lower()
            top1_prob = top5[0]["prob"]
            for domain_key, kw_tuple in NON_SOIL_DOMAIN_KEYWORDS:
                if any(kw in top1_lbl for kw in kw_tuple) and top1_prob >= 0.20:
                    return domain_key, top5[0]["label"], top5

        for domain_key, (acc_prob, first_lbl) in domain_scores.items():
            if acc_prob >= 0.34:
                return domain_key, first_lbl, top5

        return None, None, top5

    @staticmethod
    def _compute_block_texture_stats(gray_256: np.ndarray) -> Tuple[float, int, float]:
        """
        Computes mean Shannon entropy, count of granular-textured 64x64 blocks (out of 16),
        and textured block ratio across a 4x4 grid.
        """
        entropies: List[float] = []
        textured_blocks = 0
        for r in range(0, 256, 64):
            for c in range(0, 256, 64):
                patch = gray_256[r : r + 64, c : c + 64]
                hist = np.bincount(patch.ravel(), minlength=256).astype(np.float64)
                hist /= hist.sum() + 1e-9
                nz = hist[hist > 0]
                ent = float(-np.sum(nz * np.log2(nz)))
                entropies.append(ent)
                if OPENCV_AVAILABLE:
                    b_lap = float(cv2.Laplacian(patch, cv2.CV_64F).var())
                else:
                    gy, gx = np.gradient(patch.astype(np.float64))
                    b_lap = float(np.var(np.hypot(gx, gy)) * 8.0)
                if b_lap >= 25.0 and ent >= 3.0:
                    textured_blocks += 1
        mean_ent = float(np.mean(entropies)) if entropies else 0.0
        return mean_ent, textured_blocks, textured_blocks / 16.0

    @classmethod
    def _stage_b_opencv_check(cls, img_rgb: np.ndarray) -> Tuple[bool, str, str, Dict[str, Any]]:
        """
        Verifies HSV/LAB earth chromaticity, canopy/sky/UI color ratios,
        granular micro-texture (Laplacian variance + patch entropy), and
        artificial straight-line UI geometry.
        """
        if OPENCV_AVAILABLE:
            small_rgb = cv2.resize(img_rgb, (256, 256), interpolation=cv2.INTER_AREA)
            hsv = cv2.cvtColor(small_rgb, cv2.COLOR_RGB2HSV)
            lab = cv2.cvtColor(small_rgb, cv2.COLOR_RGB2LAB)
            gray = cv2.cvtColor(small_rgb, cv2.COLOR_RGB2GRAY)
        else:
            small_rgb = np.array(Image.fromarray(img_rgb).resize((256, 256)))
            gray = np.dot(small_rgb[..., :3], [0.2989, 0.5870, 0.1140]).astype(np.uint8)
            hsv = None
            lab = None

        total_px = float(gray.size)
        rgb_std = float(np.mean(np.std(small_rgb.astype(np.float32), axis=(0, 1))))
        mean_gray = float(np.mean(gray))

        if rgb_std < 4.5 or mean_gray < 12.0 or (mean_gray > 246.0 and rgb_std < 12.0):
            return False, "blank or corrupted", "general", {"rgb_std": round(rgb_std, 2), "mean_gray": round(mean_gray, 2)}

        # Texture metrics
        if OPENCV_AVAILABLE:
            lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
            gx = np.abs(cv2.Sobel(gray, cv2.CV_64F, 1, 0, ksize=3))
            gy = np.abs(cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3))
            edges = cv2.Canny(gray, 70, 170)
            lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=70, minLineLength=65, maxLineGap=6)
            long_line_count = int(len(lines)) if lines is not None else 0
        else:
            gy, gx = np.gradient(gray.astype(np.float64))
            lap_var = float(np.var(np.hypot(gx, gy)) * 8.0)
            long_line_count = 0

        patch_entropy, textured_blocks, textured_ratio = cls._compute_block_texture_stats(gray)

        # Axis-aligned UI/grid line ratio
        grad_mag = np.hypot(gx, gy)
        strong_mask = grad_mag > 35.0
        strong_count = int(np.sum(strong_mask))
        axis_aligned_ratio = 0.0
        if strong_count > 120:
            axis_mask = strong_mask & ((gx < 0.14 * gy) | (gy < 0.14 * gx))
            axis_aligned_ratio = float(np.sum(axis_mask) / strong_count)

        metrics: Dict[str, Any] = {
            "laplacian_var": round(lap_var, 2),
            "patch_entropy": round(patch_entropy, 2),
            "textured_blocks_4x4": textured_blocks,
            "textured_ratio": round(textured_ratio, 3),
            "long_line_count": long_line_count,
            "axis_aligned_ratio": round(axis_aligned_ratio, 3),
        }

        if hsv is not None and lab is not None:
            h_ch = hsv[:, :, 0]
            s_ch = hsv[:, :, 1]
            v_ch = hsv[:, :, 2]
            a_ch = lab[:, :, 1]
            b_ch = lab[:, :, 2]

            # Authentic soil hues: reds/browns/ochres/yellows OR low-sat dark/grey/black cotton/peat
            warm_earth = ((h_ch <= 28) | (h_ch >= 165)) & (v_ch >= 15) & (v_ch <= 240)
            dark_neutral_earth = (s_ch <= 75) & (v_ch >= 15) & (v_ch <= 205) & (a_ch >= 112) & (a_ch <= 162) & (b_ch >= 114) & (b_ch <= 172)
            soil_color_ratio = float(np.sum(warm_earth | dark_neutral_earth) / total_px)

            green_ratio = float(np.sum((h_ch >= 35) & (h_ch <= 85) & (s_ch > 60) & (v_ch > 25)) / total_px)
            blue_ui_ratio = float(np.sum((h_ch >= 85) & (h_ch <= 140) & (s_ch > 40)) / total_px)
            white_bg_ratio = float(np.sum((s_ch < 24) & (v_ch > 224)) / total_px)
            neon_ratio = float(np.sum((s_ch > 185) & (v_ch > 160) & (h_ch > 28) & (h_ch < 165)) / total_px)

            metrics.update(
                {
                    "soil_color_ratio": round(soil_color_ratio, 3),
                    "green_ratio": round(green_ratio, 3),
                    "blue_ui_ratio": round(blue_ui_ratio, 3),
                    "white_bg_ratio": round(white_bg_ratio, 3),
                    "neon_ratio": round(neon_ratio, 3),
                }
            )

            if green_ratio > 0.12:
                return False, "green foliage", "foliage", metrics
            if white_bg_ratio > 0.35 or (long_line_count >= 16 and axis_aligned_ratio > 0.40):
                return False, "screen or document", "general", metrics
            if blue_ui_ratio > 0.12:
                return False, "sky or blue background", "general", metrics
            if neon_ratio > 0.12 or soil_color_ratio < 0.45:
                return False, "non-soil color", "general", metrics

        # Granular micro-texture verification: require >= 75% (12/16) textured blocks
        if lap_var < 25.0 or patch_entropy < 3.0 or textured_blocks < 12:
            return False, "smooth or blurry surface", "blur_smooth", metrics

        return True, "soil", "accepted", metrics


def validate_soil_image(image_bytes: bytes, lang: str = "en") -> Dict[str, Any]:
    """
    Reusable Two-Stage Soil-Only Domain Gatekeeper.
    Must pass BEFORE SoilAnalysisService physical metrics or npk_model.onnx inference.
    """
    eff_lang = (lang or "en").strip().lower()
    if eff_lang not in ("en", "hi", "kn", "mr"):
        eff_lang = "en"

    if not image_bytes or len(image_bytes) < 512:
        subj = _localize_domain("blank or corrupted", eff_lang)
        return {
            "is_soil": False,
            "status": "rejected",
            "detected_subject": subj,
            "reason": _rejection_reason("general", subj, eff_lang),
            "stage": "integrity",
            "soil_metrics": {},
        }

    try:
        if OPENCV_AVAILABLE:
            arr = np.frombuffer(image_bytes, np.uint8)
            img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img_bgr is None:
                raise ValueError("Undecodable image")
            img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
        else:
            img_rgb = np.array(Image.open(io.BytesIO(image_bytes)).convert("RGB"))
    except Exception:
        subj = _localize_domain("blank or corrupted", eff_lang)
        return {
            "is_soil": False,
            "status": "rejected",
            "detected_subject": subj,
            "reason": _rejection_reason("general", subj, eff_lang),
            "stage": "integrity",
            "soil_metrics": {},
        }

    # Stage 0: Deep Face Detector (UltraFace ONNX) + Haar Cascades
    has_human, face_kind = SoilGatekeeper._detect_human_face(img_rgb)
    if has_human:
        subj = _localize_domain("person / portrait", eff_lang)
        return {
            "is_soil": False,
            "status": "rejected",
            "detected_subject": subj,
            "reason": _rejection_reason("general", subj, eff_lang),
            "stage": f"face_{face_kind}",
            "soil_metrics": {"face_match": face_kind},
        }

    # Stage A: Pretrained ImageNet MobileNetV2 domain check
    domain_key, raw_label, top5 = SoilGatekeeper._stage_a_classify(img_rgb)
    if domain_key is not None:
        subj = _localize_domain(domain_key, eff_lang, raw_label or "")
        kind = "foliage" if domain_key == "dense foliage / flower" else "general"
        return {
            "is_soil": False,
            "status": "rejected",
            "detected_subject": subj,
            "reason": _rejection_reason(kind, subj, eff_lang),
            "stage": "stage_a_classifier",
            "soil_metrics": {"top5": top5},
        }

    # Stage B: OpenCV Soil Color, Texture & UI Geometry Verification
    ok, fail_domain, kind, metrics = SoilGatekeeper._stage_b_opencv_check(img_rgb)
    if not ok:
        subj = _localize_domain(fail_domain, eff_lang)
        return {
            "is_soil": False,
            "status": "rejected",
            "detected_subject": subj,
            "reason": _rejection_reason(kind, subj, eff_lang),
            "stage": "stage_b_opencv",
            "soil_metrics": {**metrics, "top5": top5},
        }

    return {
        "is_soil": True,
        "status": "accepted",
        "detected_subject": "Agricultural Soil",
        "reason": "",
        "stage": "passed",
        "soil_metrics": {**metrics, "top5": top5},
    }

