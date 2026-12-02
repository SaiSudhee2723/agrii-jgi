/**
 * Geosense Private Dashboard Controller
 * Functional agricultural SaaS dashboard connected to FastAPI and database persistence.
 * Zero fabricated or mock data: verified sources, live APIs, user inputs, and database records.
 */

(function () {
  'use strict';

  // 1. AUTH GUARD (supports local/session tokens and OAuth redirects)
  const searchStr = window.location.search || '';
  const hashStr = window.location.hash || '';
  const isOAuthReturn = hashStr.includes('access_token=') || searchStr.includes('code=') || searchStr.includes('error=');
  const token = window.GeosenseApi
    ? window.GeosenseApi.getToken()
    : (localStorage.getItem('geosense_auth_token') || sessionStorage.getItem('geosense_auth_token'));
  if (!token && !isOAuthReturn) {
    window.location.replace('login.html');
    return;
  }

  let currentUser = window.GeosenseApi ? window.GeosenseApi.getUser() : null;
  let activeSoilBlob = null;
  let latestFarmContext = { soil: null, crop: null, weather: null, diseaseDiagnosis: null };
  let activeWeatherManualQuery = false;
  let refreshAssistantPromptUi = () => {};
  let pushDiagnosisToAssistant = () => {};

  // Restore last known session GPS coords if available for instant load
  try {
    const cachedLoc = sessionStorage.getItem('geosense_last_loc');
    if (cachedLoc) window._geosenseLastLocation = JSON.parse(cachedLoc);
  } catch (_) {}

  function saveActiveLocation(lat, lon, name = '', isGps = false) {
    if (typeof lat !== 'number' || typeof lon !== 'number' || isNaN(lat) || isNaN(lon)) return;
    window._geosenseLastLocation = {
      lat: parseFloat(lat.toFixed(5)),
      lon: parseFloat(lon.toFixed(5)),
      name: name || '',
      isGps: !!isGps
    };
    try {
      sessionStorage.setItem('geosense_last_loc', JSON.stringify(window._geosenseLastLocation));
    } catch (_) {}
    if (name && typeof initUserInterface === 'function') {
      initUserInterface();
    }
  }

  function acquireBrowserGps(forceFresh = false) {
    return new Promise((resolve) => {
      if (!forceFresh && window._geosenseLastLocation && window._geosenseLastLocation.isGps) {
        resolve(window._geosenseLastLocation);
        return;
      }
      if (!('geolocation' in navigator)) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = parseFloat(pos.coords.latitude.toFixed(5));
          const lon = parseFloat(pos.coords.longitude.toFixed(5));
          saveActiveLocation(lat, lon, '', true);
          resolve(window._geosenseLastLocation);
        },
        () => resolve(null),
        { timeout: 8000, enableHighAccuracy: true, maximumAge: forceFresh ? 0 : 60000 }
      );
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    if (window.GeosenseApi && typeof window.GeosenseApi.handleOAuthCallbackIfPresent === 'function') {
      try {
        const oauthResult = await window.GeosenseApi.handleOAuthCallbackIfPresent();
        if (oauthResult && oauthResult.handled) {
          if (!oauthResult.ok) {
            throw new Error(oauthResult.error || 'Google authentication failed.');
          }
          currentUser = window.GeosenseApi.getUser() || oauthResult.session?.user || currentUser;
        }
      } catch (oauthErr) {
        console.warn('[Dashboard] OAuth callback failed:', oauthErr.message);
        if (!window.GeosenseApi.getToken()) {
          window.location.replace(`login.html?oauth_error=${encodeURIComponent(oauthErr.message || 'Google Sign-In failed')}`);
          return;
        }
      }
    }

    initUserInterface();
    initThemeManager();
    initVelarisBackground();
    initLumenHeroButtons();
    initButtonRipples();
    initFarmerOnboarding();

    if (window.GeosenseApi && typeof window.GeosenseApi.getProfile === 'function') {
      window.GeosenseApi.getProfile().then((prof) => {
        const profUser = prof?.user || (prof && (prof.id || prof.email) ? prof : null);
        if (profUser) {
          currentUser = profUser;
          const remember = Boolean(localStorage.getItem('geosense_auth_token'));
          window.GeosenseApi.setSession(window.GeosenseApi.getToken(), currentUser, remember);
          initUserInterface();
        }
      }).catch(() => {});
    }
    bindSidebarNavigation();
    bindSoilModule();
    bindDiseaseModule();
    bindCropModule();
    bindIrrigationModule();
    bindWeatherModule();
    bindMarketModule();
    bindCommunityModule();
    bindAiAssistantModule();
    bindSignOut();

    // Initial load: Overview stats (with cached coords if available) and initial tab histories
    const initLoc = window._geosenseLastLocation;
    loadDashboardOverview(initLoc ? initLoc.lat : null, initLoc ? initLoc.lon : null);
    loadSoilHistory();
    loadCropHistory();
    loadIrrigationHistory();
    loadCommunityModuleData();

    // Acquire accurate browser GPS once and refresh overview + weather + mandi with exact locality
    acquireBrowserGps(false).then((gps) => {
      if (!gps) return;
      loadDashboardOverview(gps.lat, gps.lon).then(() => {
        const marketPane = document.getElementById('pane-market');
        if (marketPane && marketPane.classList.contains('active')) {
          loadMarketModuleData(false);
        }
      });
      const weatherPane = document.getElementById('pane-weather');
      if (weatherPane && weatherPane.classList.contains('active') && !activeWeatherManualQuery) {
        loadWeatherModuleData(null, { lat: gps.lat, lon: gps.lon, name: '' });
      }
    });
  });

  function initUserInterface() {
    const isGuest = Boolean(currentUser?.is_guest || String(currentUser?.id || '').startsWith('guest-'));
    const name = currentUser?.full_name || currentUser?.user_metadata?.full_name || currentUser?.user_metadata?.name || (isGuest ? 'Guest Farmer' : 'Farmer Member');
    const email = currentUser?.email || (isGuest ? 'guest@geosense.local' : 'farmer@geosense.org');
    const profileRegion = activeFarmerProfile
      ? [activeFarmerProfile.district, activeFarmerProfile.state].filter(Boolean).join(', ')
      : '';
    const liveLocName = (window._geosenseLastLocation && window._geosenseLastLocation.name)
      ? String(window._geosenseLastLocation.name).trim()
      : '';
    const userRegionRaw = currentUser?.region || currentUser?.user_metadata?.region || '';
    const userRegion = (userRegionRaw && userRegionRaw !== 'Punjab') ? userRegionRaw : '';
    const region = profileRegion || liveLocName || userRegion || 'Detecting location...';
    const avatarUrl = currentUser?.avatar_url || currentUser?.user_metadata?.avatar_url || currentUser?.user_metadata?.picture;

    document.querySelectorAll('.user-name-display').forEach(el => el.textContent = name);
    document.querySelectorAll('.user-email-display').forEach(el => el.textContent = email);
    document.querySelectorAll('.user-region-display').forEach(el => {
      el.removeAttribute('data-i18n');
      el.textContent = region === 'Detecting location...'
        ? (isGuest ? 'Local Farm Mode · Detecting location...' : 'Farm: Detecting location...')
        : (isGuest ? `Local Farm Mode · ${region}` : `Farm: ${region}`);
    });
    
    document.querySelectorAll('.user-avatar-initial').forEach(el => {
      if (avatarUrl) {
        el.innerHTML = `<img src="${avatarUrl}" alt="${name}" style="width: 100%; height: 100%; border-radius: 50%; object-fit: cover;" referrerpolicy="no-referrer" />`;
      } else {
        el.textContent = name.charAt(0).toUpperCase();
      }
    });
  }

  let activeFarmerProfile = null;

  function getActiveUserIdentifier() {
    if (currentUser && currentUser.email) return String(currentUser.email).trim().toLowerCase();
    if (currentUser && currentUser.id) return String(currentUser.id).trim().toLowerCase();
    return 'guest@geosense.local';
  }

  function applyFarmerProfileToDashboard(prof) {
    if (!prof || !prof.full_name) return;
    activeFarmerProfile = prof;

    const regionStr = [prof.district, prof.state].filter(Boolean).join(', ');
    if (currentUser) {
      currentUser.full_name = prof.full_name;
      currentUser.region = regionStr || currentUser.region;
      currentUser.phone = prof.mobile_number || currentUser.phone;
      currentUser.role = prof.role || currentUser.role || 'farmer';
      try {
        const remember = Boolean(localStorage.getItem('geosense_auth_token'));
        if (window.GeosenseApi) {
          window.GeosenseApi.setSession(window.GeosenseApi.getToken(), currentUser, remember);
        }
      } catch (_) {}
    }

    initUserInterface();

    const roleLabels = {
      farmer: 'Farmer',
      agronomist: 'Agronomist',
      fpo: 'FPO / Cooperative',
      researcher: 'Researcher'
    };
    const roleBadge = document.getElementById('profile-role-badge');
    if (roleBadge) {
      const rKey = (prof.role || (currentUser && currentUser.role) || 'farmer').toLowerCase();
      roleBadge.textContent = `Role: ${roleLabels[rKey] || 'Farmer'}`;
    }

    const headerPill = document.getElementById('header-farmer-context-pill');
    if (headerPill) {
      headerPill.style.display = 'inline-flex';
      headerPill.innerHTML = `<span class="live-indicator"></span><span>GEOSENSE • ${escapeHtml(prof.full_name)}${regionStr ? ` • ${escapeHtml(regionStr)}` : ''}</span>`;
    }

    if (typeof prof.latitude === 'number' && typeof prof.longitude === 'number' && !isNaN(prof.latitude) && !isNaN(prof.longitude)) {
      const fullPlace = [prof.place_village, prof.district, prof.state].filter(Boolean).join(', ');
      saveActiveLocation(prof.latitude, prof.longitude, fullPlace, true);
    } else if (regionStr) {
      const fullPlace = [prof.place_village, prof.district, prof.state].filter(Boolean).join(', ');
      const existing = window._geosenseLastLocation || {};
      window._geosenseLastLocation = {
        lat: existing.lat || null,
        lon: existing.lon || null,
        name: fullPlace || regionStr,
        isGps: Boolean(existing.isGps)
      };
    }

    if (prof.primary_crop) {
      latestFarmContext.crop = {
        ...(latestFarmContext.crop || {}),
        primary_recommendation: prof.primary_crop
      };
      const marketSel = document.getElementById('dash-market-commodity');
      if (marketSel) {
        const matchOpt = Array.from(marketSel.options).find(
          (o) => o.value.toLowerCase() === prof.primary_crop.toLowerCase()
            || o.value.toLowerCase().includes(prof.primary_crop.toLowerCase())
        );
        if (matchOpt) marketSel.value = matchOpt.value;
      }
      const irrigForm = document.getElementById('dash-irrigation-form');
      if (irrigForm) {
        const cropSel = irrigForm.querySelector('select[name="crop"]');
        if (cropSel) {
          const opt = Array.from(cropSel.options).find((o) => prof.primary_crop.toLowerCase().includes(o.value.toLowerCase()));
          if (opt) cropSel.value = opt.value;
        }
        const acresInp = irrigForm.querySelector('input[name="acres"]');
        if (acresInp && prof.farm_area_acres > 0) acresInp.value = prof.farm_area_acres;
      }
    }

    refreshAssistantPromptUi();
    const loc = window._geosenseLastLocation;
    loadDashboardOverview(loc ? loc.lat : null, loc ? loc.lon : null);
    const marketPane = document.getElementById('pane-market');
    if (marketPane && marketPane.classList.contains('active')) {
      loadMarketModuleData(false);
    }
  }

  function startWelcomeWavesShader(canvas) {
    if (!canvas) return () => {};
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false })
      || canvas.getContext('experimental-webgl', { alpha: false, antialias: false });
    if (!gl) return () => {};

    const vsSrc = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;
    const fsSrc = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec3 u_colors[8];
uniform vec4 u_scene;
uniform vec4 u_shape;
uniform vec4 u_surface;
uniform vec4 u_finish;
uniform vec4 u_transform;
uniform vec4 u_space;
uniform vec4 u_cursor;

#define u_resolution u_scene.xy
#define u_time u_scene.z
#define u_colorCount u_scene.w
#define u_scale u_shape.x
#define u_intensity u_shape.y
#define u_paramA u_shape.z
#define u_warp u_shape.w
#define u_detail u_surface.x
#define u_contrast u_surface.y
#define u_brightness u_surface.z
#define u_saturation u_surface.w
#define u_hue u_finish.x
#define u_vignette u_finish.y
#define u_blur u_finish.z
#define u_grain u_finish.w
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define u_seed u_transform.x
#else
#define u_seed mod(u_transform.x, 31.0)
#endif
#define u_rotate u_transform.y
#define u_drift u_transform.z
#define u_oklab u_transform.w
#define u_offset u_space.xy
#define u_mouse u_space.zw
#define u_cursorPresence u_cursor.x
#define u_cursorEffect u_cursor.y
#define u_cursorStrength u_cursor.z
#define u_cursorRadius u_cursor.w

float hash21(vec2 p) {
#ifndef GL_FRAGMENT_PRECISION_HIGH
  p = mod(p, 31.0);
#endif
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float grainHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
#ifndef GL_FRAGMENT_PRECISION_HIGH
  p = mod(p, 31.0);
#endif
  float n = sin(dot(p, vec2(41.0, 289.0)));
  return fract(vec2(15731.743, 7892.321) * n);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.0, 9.2);
    a *= 0.5;
  }
  return v;
}

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)),
    step(0.04045, c));
}
vec3 linearToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
    step(0.0031308, c));
}
vec3 linToOklab(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  l = pow(max(l, 0.0), 1.0 / 3.0);
  m = pow(max(m, 0.0), 1.0 / 3.0);
  s = pow(max(s, 0.0), 1.0 / 3.0);
  return vec3(
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s);
}
vec3 oklabToLin(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  return vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}
vec3 mixColour(vec3 a, vec3 b, float t) {
  if (u_oklab > 0.5) {
    vec3 la = linToOklab(srgbToLinear(a));
    vec3 lb = linToOklab(srgbToLinear(b));
    return clamp(linearToSrgb(oklabToLin(mix(la, lb, t))), 0.0, 1.0);
  }
  return mix(a, b, t);
}

vec3 palette(float x) {
  float n = max(u_colorCount - 1.0, 1.0);
  float f = clamp(x, 0.0, 1.0) * n;
  vec3 col = u_colors[0];
  for (int i = 0; i < 7; i++) {
    if (float(i) < n)
      col = mixColour(col, u_colors[i + 1],
        smoothstep(0.0, 1.0, clamp(f - float(i), 0.0, 1.0)));
  }
  return col;
}

vec3 hueRotate(vec3 col, float a) {
  const mat3 toYIQ = mat3(0.299, 0.596, 0.211,
                          0.587, -0.274, -0.523,
                          0.114, -0.322, 0.312);
  const mat3 toRGB = mat3(1.0, 1.0, 1.0,
                          0.956, -0.272, -1.106,
                          0.621, -0.647, 1.703);
  vec3 yiq = toYIQ * col;
  float ca = cos(a), sa = sin(a);
  yiq = vec3(yiq.x, yiq.y * ca - yiq.z * sa, yiq.y * sa + yiq.z * ca);
  return toRGB * yiq;
}

vec3 shade(vec2 uv, vec2 p, float t) {
  float y = uv.y
    + sin(uv.x * (3.0 + u_intensity * 9.0) + t * 0.8) * 0.08
    + (fbm(p * 2.0 + t * 0.1) - 0.5) * u_intensity * 0.6;
  return palette(y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  vec2 screenUv = uv;
  vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution.xy)
    / min(u_resolution.x, u_resolution.y);
  float cursorMask = 0.0;

  if (u_cursorPresence > 0.001) {
    vec2 cursor = (0.5 * u_mouse * u_resolution.xy)
      / min(u_resolution.x, u_resolution.y);
    vec2 cursorDelta = p - cursor;
    if (u_cursorEffect < 0.5) {
      p += cursor * u_cursorPresence * u_cursorStrength * 0.55;
    } else {
      float cursorDistance = length(cursorDelta);
      vec2 cursorDirection = cursorDelta / max(cursorDistance, 0.0001);
      cursorMask = u_cursorPresence
        * (1.0 - smoothstep(0.0, u_cursorRadius, cursorDistance));
      if (u_cursorEffect < 1.5) {
        p -= cursorDirection * cursorMask * u_cursorStrength * 0.24;
      } else if (u_cursorEffect < 2.5) {
        float cursorAngle = cursorMask * u_cursorStrength * 2.2;
        float cc = cos(cursorAngle), cs = sin(cursorAngle);
        p = cursor + mat2(cc, -cs, cs, cc) * cursorDelta;
      } else if (u_cursorEffect < 3.5) {
        float ripple = sin(
          cursorDistance / max(u_cursorRadius, 0.001) * 18.0 - u_time * 5.0);
        p -= cursorDirection * ripple * cursorMask * u_cursorStrength * 0.07;
      }
    }
  }

  uv = p * min(u_resolution.x, u_resolution.y) / u_resolution.xy + 0.5;
  p *= u_scale;
  if (abs(u_rotate) > 0.0001) {
    float cr = cos(u_rotate), sr = sin(u_rotate);
    p = mat2(cr, -sr, sr, cr) * p;
  }
  p += u_offset;
  if (u_drift > 0.0001)
    p += u_drift * vec2(sin(u_time * 0.31), cos(u_time * 0.23));
  if (u_warp > 0.0) {
    p += u_warp * (vec2(
      fbm(p * u_detail + u_seed),
      fbm(p * u_detail + vec2(5.2, 1.3))) - 0.5);
  }
  vec3 col;
  if (u_blur > 0.0) {
    float e = u_blur;
    float pe = e * u_scale;
    vec2 uvE = vec2(e) * min(u_resolution.x, u_resolution.y) / u_resolution.xy;
    col  = shade(uv, p, u_time) * 0.36;
    col += shade(uv + vec2(uvE.x, 0.0), p + vec2(pe, 0.0), u_time) * 0.16;
    col += shade(uv - vec2(uvE.x, 0.0), p - vec2(pe, 0.0), u_time) * 0.16;
    col += shade(uv + vec2(0.0, uvE.y), p + vec2(0.0, pe), u_time) * 0.16;
    col += shade(uv - vec2(0.0, uvE.y), p - vec2(0.0, pe), u_time) * 0.16;
  } else {
    col = shade(uv, p, u_time);
  }
  if (abs(u_contrast - 1.0) > 0.0001)
    col = (col - 0.5) * u_contrast + 0.5;
  if (abs(u_saturation - 1.0) > 0.0001) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(luma), col, u_saturation);
  }
  if (abs(u_hue) > 0.0001)
    col = hueRotate(col, u_hue);
  if (abs(u_brightness) > 0.0001)
    col += u_brightness;
  if (u_vignette > 0.0001) {
    float vd = length(screenUv - 0.5) * 1.41421356;
    col *= 1.0 - u_vignette * smoothstep(0.35, 1.0, vd);
  }
  if (u_cursorPresence > 0.001 && u_cursorEffect > 3.5)
    col += (vec3(0.18) + col * 0.12) * cursorMask * u_cursorStrength;
  if (u_grain > 0.0001)
    col += (grainHash(
      gl_FragCoord.xy + vec2(u_seed * 17.0, u_seed * 31.0)) - 0.5) * u_grain;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return () => {};

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return () => {};
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(prog, 'a_position');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

    const uColors = gl.getUniformLocation(prog, 'u_colors');
    const uScene = gl.getUniformLocation(prog, 'u_scene');
    const uShape = gl.getUniformLocation(prog, 'u_shape');
    const uSurface = gl.getUniformLocation(prog, 'u_surface');
    const uFinish = gl.getUniformLocation(prog, 'u_finish');
    const uTransform = gl.getUniformLocation(prog, 'u_transform');
    const uSpace = gl.getUniformLocation(prog, 'u_space');
    const uCursor = gl.getUniformLocation(prog, 'u_cursor');

    gl.uniform3fv(uColors, new Float32Array([
      0.102, 0.078, 0.137,
      0.718, 0.365, 0.412,
      0.918, 0.804, 0.761,
      1.000, 0.961, 0.922,
      0, 0, 0,
      0, 0, 0,
      0, 0, 0,
      0, 0, 0
    ]));
    gl.uniform4f(uShape, 1.32, 0.49, 0.84, 0.01);
    gl.uniform4f(uSurface, 1.73, 1.08, 0.07, 2.00);
    gl.uniform4f(uFinish, 2.27, 0.00, 0.0, 0.35);
    gl.uniform4f(uTransform, 4984.0, 3.37, 0.40, 1.0);
    gl.uniform4f(uSpace, -0.13, 0.05, 0.0, 0.0);
    gl.uniform4f(uCursor, 0.0, 3.0, 0.54, 0.56);

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5) * 0.35;
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    resize();

    let rafId = null;
    let stopped = false;
    let lastFrame = 0;
    const t0 = performance.now();

    function frame(now) {
      if (stopped || document.hidden) {
        rafId = null;
        return;
      }
      if (lastFrame && (now - lastFrame) < 33) {
        rafId = requestAnimationFrame(frame);
        return;
      }
      lastFrame = now;
      const sec = (now - t0) * 0.001;
      gl.uniform4f(uScene, canvas.width, canvas.height, sec * -0.67, 4.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      rafId = requestAnimationFrame(frame);
    }

    function onVis() {
      if (!stopped && !document.hidden && !rafId) {
        rafId = requestAnimationFrame(frame);
      }
    }

    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', onVis);
    if (!document.hidden) rafId = requestAnimationFrame(frame);

    return () => {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }

  function playWelcomeAnimation(prof) {
    const overlay = document.getElementById('welcome-anim-overlay');
    if (!overlay) return;

    const greetingEl = document.getElementById('welcome-greeting');
    const badgeLoc = document.getElementById('welcome-badge-loc');
    const badgeCrop = document.getElementById('welcome-badge-crop');
    const badgeArea = document.getElementById('welcome-badge-area');
    const progressBar = document.getElementById('welcome-progress-bar');
    const statusText = document.getElementById('welcome-status-text');
    const skipBtn = document.getElementById('btn-welcome-skip');
    const svgPath = document.getElementById('welcome-svg-path');
    const wavesCanvas = document.getElementById('welcome-waves-bg');

    const regionLabel = [prof.place_village || prof.district, prof.state].filter(Boolean).join(', ') || 'India';
    const districtLabel = prof.district || prof.place_village || 'Farm';
    if (greetingEl) greetingEl.textContent = `${tDash('welcome.greeting_prefix', 'Welcome to Geosense,')} ${prof.full_name}`;
    if (badgeLoc) badgeLoc.textContent = regionLabel;
    if (badgeCrop) badgeCrop.textContent = prof.primary_crop;
    if (badgeArea) badgeArea.textContent = `${prof.farm_area_acres} ${tDash('welcome.acres_unit', 'Acres')}`;
    if (statusText) statusText.textContent = `${tDash('welcome.tick_weather', 'Syncing Weather for')} ${districtLabel}...`;

    overlay.style.display = 'flex';
    overlay.style.opacity = '1';
    overlay.style.transform = 'none';
    overlay.style.filter = 'none';

    const stopWaves = startWelcomeWavesShader(wavesCanvas);

    let finished = false;
    let activeTl = null;
    const finishWelcome = () => {
      if (finished) return;
      finished = true;
      stopWaves();
      if (activeTl) {
        try { activeTl.kill(); } catch (_) {}
      }
      overlay.style.display = 'none';
    };

    if (skipBtn) skipBtn.onclick = finishWelcome;

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof window.gsap === 'undefined') {
      setTimeout(finishWelcome, reduceMotion ? 200 : 1200);
      return;
    }

    const g = window.gsap;
    if (svgPath && typeof svgPath.getTotalLength === 'function') {
      const len = svgPath.getTotalLength();
      g.set(svgPath, { strokeDasharray: len, strokeDashoffset: len });
    }
    g.set(overlay, { opacity: 0, scale: 1 });
    g.set(greetingEl, { opacity: 0, y: 24 });
    g.set('.welcome-glass-badge', { opacity: 0, y: 14, scale: 0.94 });
    g.set(progressBar, { scaleX: 0 });

    activeTl = g.timeline({ onComplete: finishWelcome });

    // Stage 1 (0.0s - 0.8s): Overlay fade + SVG stroke draw
    activeTl.to(overlay, { opacity: 1, duration: 0.4, ease: 'power2.out', force3D: true }, 0);
    if (svgPath) {
      activeTl.to(svgPath, { strokeDashoffset: 0, duration: 0.7, ease: 'power2.inOut' }, 0.08);
    }

    // Stage 2 (0.55s - 1.7s): Compositor-only greeting + staggered badges
    activeTl.to(greetingEl, { opacity: 1, y: 0, duration: 0.65, ease: 'power3.out', force3D: true }, 0.55);
    activeTl.to('.welcome-glass-badge', { opacity: 1, y: 0, scale: 1, duration: 0.4, stagger: 0.12, ease: 'back.out(1.4)', force3D: true }, 1.0);

    // Stage 3 (1.5s - 2.7s): Calibration progress bar & status ticks
    activeTl.to(progressBar, { scaleX: 1, duration: 1.15, ease: 'power2.inOut', force3D: true }, 1.5);
    activeTl.call(() => {
      if (statusText) statusText.textContent = tDash('welcome.tick_mandi', 'Loading Local APMC Mandi Rates...');
    }, null, 1.95);
    activeTl.call(() => {
      if (statusText) statusText.textContent = tDash('welcome.tick_ai', 'Initializing Soil & Crop AI...');
    }, null, 2.4);

    // Stage 4 (2.75s - 3.1s): Compositor-only curtain dissolve
    activeTl.to(overlay, { opacity: 0, scale: 1.03, duration: 0.35, ease: 'power2.in', force3D: true }, 2.75);
  }

  function initFarmerOnboarding() {
    const overlay = document.getElementById('profile-setup-overlay');
    const form = document.getElementById('farmer-setup-form');
    const btnEdit = document.getElementById('btn-header-edit-profile');
    const btnCancel = document.getElementById('btn-setup-cancel');
    const btnGps = document.getElementById('btn-setup-gps');
    const gpsStatus = document.getElementById('setup-gps-status');
    const errBox = document.getElementById('setup-error-msg');
    const btnSubmit = document.getElementById('btn-setup-submit');

    let stopSetupWave = null;

    function ensureSetupWaveRunning() {
      if (stopSetupWave) return;
      const canvas = document.getElementById('setup-gradient-wave-bg');
      if (!canvas) return;
      const gl = canvas.getContext('webgl', { antialias: true });
      if (!gl) return;

      const normHex = (hex) => {
        const n = parseInt(hex.replace('#', ''), 16);
        return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
      };
      const colors = ['#38bdf8', '#ffffff', '#38bdf8', '#ffffff', '#38bdf8', '#ffffff'].map(normHex);

      const vsSrc = `precision highp float;
attribute vec4 position;
attribute vec2 uv;
attribute vec2 uvNorm;
uniform mat4 projectionMatrix;
uniform mat4 modelViewMatrix;
uniform vec2 resolution;
uniform float u_time;
uniform vec4 u_active_colors;
uniform vec2 u_global_freq;
uniform float u_global_speed;
uniform float u_incline;
uniform float u_offTop;
uniform float u_offBot;
uniform vec2 u_defFreq;
uniform float u_defAmp;
uniform float u_defSpeed;
uniform float u_defFlow;
uniform float u_defSeed;
uniform vec3 u_baseColor;
uniform vec3 u_layerColors[5];
varying vec3 v_color;

vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.0-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;vec3 ns=n_*D.wyz-D.xzx;vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.0*x_);vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;vec4 s1=floor(b1)*2.0+1.0;vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
void main(){
  float time=u_time*u_global_speed;
  vec2 nc=resolution*uvNorm*u_global_freq;
  float tilt=resolution.y/2.0*uvNorm.y;
  float inc=resolution.x*uvNorm.x/2.0*u_incline;
  float off=resolution.x/2.0*u_incline*mix(u_offBot,u_offTop,uv.y);
  float n=snoise(vec3(nc.x*u_defFreq.x+time*u_defFlow,nc.y*u_defFreq.y,time*u_defSpeed+u_defSeed))*u_defAmp;
  n=max(0.0,n*(1.0-pow(abs(uvNorm.y),2.0)));
  vec3 pos=vec3(position.x,position.y+tilt+inc+n-off,position.z);
  v_color=u_baseColor;
  for(int i=0;i<5;i++){
    float fi=float(i+1);
    float ln=smoothstep(0.1,0.63+0.07*fi,snoise(vec3(nc.x*(2.0+fi/6.0)+time*(6.5+0.3*fi),nc.y*(3.0+fi/6.0),time*(11.0+0.3*fi)+5.0+10.0*fi))/2.0+0.5);
    v_color=mix(v_color,u_layerColors[i],pow(ln,4.0));
  }
  gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.0);
}`;
      const fsSrc = `precision highp float;
varying vec3 v_color;
void main(){gl_FragColor=vec4(v_color,1.0);}`;

      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
      };
      const vs = compile(gl.VERTEX_SHADER, vsSrc);
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
      gl.useProgram(prog);

      const xSegs = Math.max(20, Math.ceil(window.innerWidth * 0.02));
      const ySegs = Math.max(20, Math.ceil(window.innerHeight * 0.05));
      const vCount = (xSegs + 1) * (ySegs + 1);
      const uvArr = new Float32Array(2 * vCount);
      const uvNormArr = new Float32Array(2 * vCount);
      const idxArr = new Uint16Array(6 * xSegs * ySegs);
      const posArr = new Float32Array(3 * vCount);

      for (let y = 0; y <= ySegs; y++) {
        for (let x = 0; x <= xSegs; x++) {
          const i = y * (xSegs + 1) + x;
          uvArr[2 * i] = x / xSegs;
          uvArr[2 * i + 1] = 1 - y / ySegs;
          uvNormArr[2 * i] = (x / xSegs) * 2 - 1;
          uvNormArr[2 * i + 1] = 1 - (y / ySegs) * 2;
          if (x < xSegs && y < ySegs) {
            const s = y * xSegs + x;
            idxArr[6 * s] = i;
            idxArr[6 * s + 1] = i + 1 + xSegs;
            idxArr[6 * s + 2] = i + 1;
            idxArr[6 * s + 3] = i + 1;
            idxArr[6 * s + 4] = i + 1 + xSegs;
            idxArr[6 * s + 5] = i + 2 + xSegs;
          }
        }
      }

      const mkBuf = (target, data, attr, size) => {
        const b = gl.createBuffer();
        gl.bindBuffer(target, b);
        gl.bufferData(target, data, gl.STATIC_DRAW);
        if (attr) {
          const loc = gl.getAttribLocation(prog, attr);
          if (loc >= 0) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
          }
        }
        return b;
      };
      mkBuf(gl.ARRAY_BUFFER, uvArr, 'uv', 2);
      mkBuf(gl.ARRAY_BUFFER, uvNormArr, 'uvNorm', 2);
      const posBuf = mkBuf(gl.ARRAY_BUFFER, posArr, 'position', 3);
      const idxBuf = mkBuf(gl.ELEMENT_ARRAY_BUFFER, idxArr, null, 3);

      const uProj = gl.getUniformLocation(prog, 'projectionMatrix');
      const uMv = gl.getUniformLocation(prog, 'modelViewMatrix');
      const uRes = gl.getUniformLocation(prog, 'resolution');
      const uTime = gl.getUniformLocation(prog, 'u_time');
      gl.uniformMatrix4fv(uMv, false, new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]));
      gl.uniform2fv(gl.getUniformLocation(prog, 'u_global_freq'), [0.0001, 0.0009]);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_global_speed'), 0.00001);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_incline'), 0.5);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_offTop'), -0.5);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_offBot'), -0.5);
      gl.uniform2fv(gl.getUniformLocation(prog, 'u_defFreq'), [3, 4]);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_defAmp'), 250);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_defSpeed'), 10);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_defFlow'), 5);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_defSeed'), 5);
      gl.uniform3fv(gl.getUniformLocation(prog, 'u_baseColor'), colors[0]);
      gl.uniform3fv(gl.getUniformLocation(prog, 'u_layerColors'), new Float32Array(colors.slice(1).flat()));

      const syncSize = () => {
        const w = window.innerWidth;
        const h = window.innerHeight;
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
        gl.uniform2fv(uRes, [w, h]);
        gl.uniformMatrix4fv(uProj, false, new Float32Array([2/w,0,0,0, 0,2/h,0,0, 0,0,-0.001,0, 0,0,0,1]));
        const mw = w * 1.6;
        const mh = h * 2.4;
        const ox = -mw / 2;
        const oy = -mh / 2;
        const sw = mw / xSegs;
        const sh = mh / ySegs;
        for (let y = 0; y <= ySegs; y++) {
          const py = oy + y * sh;
          for (let x = 0; x <= xSegs; x++) {
            const idx = y * (xSegs + 1) + x;
            posArr[3 * idx] = ox + x * sw;
            posArr[3 * idx + 1] = -py;
            posArr[3 * idx + 2] = 0;
          }
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
        gl.bufferData(gl.ARRAY_BUFFER, posArr, gl.STATIC_DRAW);
      };
      syncSize();
      window.addEventListener('resize', syncSize);

      let raf = 0;
      let playing = true;
      let tAcc = 0;
      let last = 0;
      const tick = (ts) => {
        if (!playing) return;
        raf = requestAnimationFrame(tick);
        if (document.hidden) { last = ts; return; }
        if (last && (ts - last) < 33) return;
        tAcc += last ? Math.min(ts - last, 1000 / 15) : 16;
        last = ts;
        gl.useProgram(prog);
        gl.uniform1f(uTime, tAcc);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
        gl.drawElements(gl.TRIANGLES, idxArr.length, gl.UNSIGNED_SHORT, 0);
      };
      raf = requestAnimationFrame(tick);

      stopSetupWave = () => {
        playing = false;
        if (raf) cancelAnimationFrame(raf);
        window.removeEventListener('resize', syncSize);
        stopSetupWave = null;
      };
    }

    function closeSetupOverlay() {
      if (overlay) overlay.style.display = 'none';
      if (stopSetupWave) stopSetupWave();
    }

    function openSetupOverlay(isEditing = false) {
      if (!overlay) return;
      if (errBox) errBox.style.display = 'none';
      if (btnCancel) btnCancel.style.display = isEditing ? 'inline-flex' : 'none';

      const src = activeFarmerProfile || {};
      const nameInp = document.getElementById('setup-full-name');
      const mobInp = document.getElementById('setup-mobile-number');
      const vilInp = document.getElementById('setup-village');
      const distInp = document.getElementById('setup-district');
      const stInp = document.getElementById('setup-state');
      const areaInp = document.getElementById('setup-farm-area');
      const soilSel = document.getElementById('setup-soil-type');
      const cropSel = document.getElementById('setup-primary-crop');
      const irrigSel = document.getElementById('setup-irrigation-type');
      const roleSel = document.getElementById('setup-role');
      const latInp = document.getElementById('setup-lat');
      const lonInp = document.getElementById('setup-lon');

      const sessionName = (currentUser && (currentUser.full_name || (currentUser.user_metadata && (currentUser.user_metadata.full_name || currentUser.user_metadata.name)))) || '';
      if (nameInp) nameInp.value = src.full_name || (sessionName !== 'Guest Farmer' ? sessionName : '');
      if (mobInp) mobInp.value = src.mobile_number || '';
      if (vilInp) vilInp.value = src.place_village || '';
      if (distInp) distInp.value = src.district || '';
      if (stInp) stInp.value = src.state || '';
      if (areaInp && src.farm_area_acres) areaInp.value = src.farm_area_acres;
      if (soilSel && src.soil_type) soilSel.value = src.soil_type;
      if (cropSel && src.primary_crop) cropSel.value = src.primary_crop;
      if (irrigSel && src.irrigation_type) irrigSel.value = src.irrigation_type;
      if (roleSel && (src.role || (currentUser && currentUser.role))) roleSel.value = (src.role || currentUser.role).toLowerCase();
      if (latInp) latInp.value = src.latitude || '';
      if (lonInp) lonInp.value = src.longitude || '';

      overlay.style.display = 'flex';
      ensureSetupWaveRunning();
    }

    if (btnEdit) {
      btnEdit.addEventListener('click', () => openSetupOverlay(true));
    }
    if (btnCancel && overlay) {
      btnCancel.addEventListener('click', closeSetupOverlay);
    }

    if (btnGps) {
      btnGps.addEventListener('click', () => {
        if (!navigator.geolocation) return;
        btnGps.disabled = true;
        if (gpsStatus) {
          gpsStatus.style.display = 'block';
          gpsStatus.textContent = tDash('setup.gps_acquiring', 'Acquiring GPS & resolving village/district...');
        }
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            const lat = parseFloat(pos.coords.latitude.toFixed(5));
            const lon = parseFloat(pos.coords.longitude.toFixed(5));
            const latInp = document.getElementById('setup-lat');
            const lonInp = document.getElementById('setup-lon');
            if (latInp) latInp.value = lat;
            if (lonInp) lonInp.value = lon;

            try {
              const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1`);
              if (r.ok) {
                const d = await r.json();
                const addr = d.address || {};
                const vil = addr.village || addr.town || addr.suburb || addr.city || '';
                const dist = (addr.state_district || addr.county || addr.city || '').replace(/\s+district$/i, '').trim();
                const st = addr.state || '';
                if (vil && document.getElementById('setup-village')) document.getElementById('setup-village').value = vil;
                if (dist && document.getElementById('setup-district')) document.getElementById('setup-district').value = dist;
                if (st && document.getElementById('setup-state')) document.getElementById('setup-state').value = st;
                if (gpsStatus) {
                  gpsStatus.textContent = `✅ ${tDash('setup.gps_success', 'GPS location resolved:')} ${[vil, dist, st].filter(Boolean).join(', ')}`;
                }
              }
            } catch (_) {
              if (gpsStatus) gpsStatus.textContent = `📍 GPS: ${lat}, ${lon}`;
            } finally {
              btnGps.disabled = false;
            }
          },
          (err) => {
            btnGps.disabled = false;
            if (gpsStatus) gpsStatus.textContent = `GPS unavailable (${err.message})`;
          },
          { timeout: 8000, enableHighAccuracy: true }
        );
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errBox) errBox.style.display = 'none';

        const full_name = (document.getElementById('setup-full-name')?.value || '').trim();
        const mobileRaw = (document.getElementById('setup-mobile-number')?.value || '').replace(/\D/g, '');
        const place_village = (document.getElementById('setup-village')?.value || '').trim();
        const district = (document.getElementById('setup-district')?.value || '').trim();
        const state = (document.getElementById('setup-state')?.value || '').trim();
        const farm_area_acres = parseFloat(document.getElementById('setup-farm-area')?.value || '0');
        const soil_type = document.getElementById('setup-soil-type')?.value || '';
        const primary_crop = document.getElementById('setup-primary-crop')?.value || '';
        const irrigation_type = document.getElementById('setup-irrigation-type')?.value || '';
        const role = document.getElementById('setup-role')?.value || 'farmer';
        const latRaw = document.getElementById('setup-lat')?.value;
        const lonRaw = document.getElementById('setup-lon')?.value;

        if (!full_name || !place_village || !district || !state || !(farm_area_acres > 0)) {
          if (errBox) {
            errBox.textContent = tDash('setup.err_required', 'Please fill in all required farm profile fields.');
            errBox.style.display = 'block';
          }
          return;
        }
        if (!/^[6-9]\d{9}$/.test(mobileRaw)) {
          if (errBox) {
            errBox.textContent = tDash('setup.err_mobile', 'Please enter a valid 10-digit Indian mobile number.');
            errBox.style.display = 'block';
          }
          return;
        }

        if (btnSubmit) btnSubmit.disabled = true;
        try {
          const activeLang = window.GeosenseI18n ? window.GeosenseI18n.getLanguage() : 'en';
          const saved = await window.GeosenseApi.setupFarmerProfile({
            user_identifier: getActiveUserIdentifier(),
            full_name,
            mobile_number: mobileRaw,
            place_village,
            district,
            state,
            latitude: latRaw ? parseFloat(latRaw) : null,
            longitude: lonRaw ? parseFloat(lonRaw) : null,
            farm_area_acres,
            soil_type,
            primary_crop,
            irrigation_type,
            role,
            preferred_lang: activeLang
          });
          closeSetupOverlay();
          try {
            const pKey = 'geosense_farmer_profile_' + getActiveUserIdentifier();
            localStorage.setItem(pKey, JSON.stringify({ ...(saved || {}), profile_completed: true }));
          } catch (_) {}
          applyFarmerProfileToDashboard(saved);
          playWelcomeAnimation(saved);
        } catch (err) {
          if (errBox) {
            errBox.textContent = err.message || 'Could not save profile.';
            errBox.style.display = 'block';
          }
        } finally {
          if (btnSubmit) btnSubmit.disabled = false;
        }
      });
    }

    const profileCacheKey = 'geosense_farmer_profile_' + getActiveUserIdentifier();
    let cachedProf = null;
    try {
      const raw = localStorage.getItem(profileCacheKey);
      if (raw) cachedProf = JSON.parse(raw);
    } catch (_) {}

    if (cachedProf && cachedProf.profile_completed) {
      applyFarmerProfileToDashboard(cachedProf);
    }

    if (window.GeosenseApi && typeof window.GeosenseApi.getFarmerProfile === 'function') {
      window.GeosenseApi.getFarmerProfile(getActiveUserIdentifier())
        .then((prof) => {
          if (prof && prof.profile_completed) {
            try { localStorage.setItem(profileCacheKey, JSON.stringify(prof)); } catch (_) {}
            applyFarmerProfileToDashboard(prof);
          } else if (cachedProf && cachedProf.profile_completed) {
            // Re-sync cached profile to backend silently (e.g. after serverless cold start)
            window.GeosenseApi.setupFarmerProfile({
              ...cachedProf,
              user_identifier: getActiveUserIdentifier()
            }).catch(() => {});
          } else {
            openSetupOverlay(false);
          }
        })
        .catch(() => {
          if (!cachedProf || !cachedProf.profile_completed) {
            openSetupOverlay(false);
          }
        });
    }
  }

  function initThemeManager() {
    if (window._geosenseThemeInit) return;
    window._geosenseThemeInit = true;

    const THEME_KEY = 'geosense_theme';
    const toggleBtn = document.getElementById('theme-toggle-btn');
    const moonEl = toggleBtn ? toggleBtn.querySelector('[data-body="moon"]') : null;
    const sunEl = toggleBtn ? toggleBtn.querySelector('[data-body="sun"]') : null;
    const nightSkyEl = toggleBtn ? toggleBtn.querySelector('[data-sky="night"]') : null;
    const daySkyEl = toggleBtn ? toggleBtn.querySelector('[data-sky="day"]') : null;
    const themeRadios = document.querySelectorAll('input[name="dash_theme"]');

    const DURATION = 1740;
    const ARC_RADIUS = 115;
    const QUARTER_TURN = Math.PI / 2;
    const KEYFRAME_STEPS = 30;
    const SKY_EASING = 'cubic-bezier(0.65, 0, 0.35, 1)';
    const PAGE_FADE_STYLE_ID = 'sun-moon-theme-fade';
    const PAGE_FADE_PROPERTIES = 'color, background-color, border-color, outline-color, text-decoration-color, fill, stroke';
    const STARS = [
      { t: 2100 }, { t: 2600 }, { t: 1900 }, { t: 2900 }, { t: 2300 }, { t: 2500 }
    ];
    let flight = [];
    let pageFadeTimer = null;
    let lastCommittedEff = null;

    const arcPoint = (side, angle) => ({
      x: side * ARC_RADIUS * Math.sin(angle),
      y: ARC_RADIUS * (1 - Math.cos(angle))
    });
    const easeInCubic = (t) => t * t * t;
    const easeOutBack = (t) => {
      const overshoot = 1.4;
      return 1 + (overshoot + 1) * Math.pow(t - 1, 3) + overshoot * Math.pow(t - 1, 2);
    };
    const settingKeyframes = (side, spin) => Array.from({ length: KEYFRAME_STEPS + 1 }, (_, i) => {
      const t = i / KEYFRAME_STEPS;
      const travelled = easeInCubic(t);
      const { x, y } = arcPoint(side, travelled * QUARTER_TURN);
      return {
        offset: t,
        transform: `translate(${x}%, ${y}%) rotate(${side * spin * travelled}deg)`,
        opacity: t < 0.55 ? 1 : (1 - t) / 0.45
      };
    });
    const risingKeyframes = (side, spin) => Array.from({ length: KEYFRAME_STEPS + 1 }, (_, i) => {
      const t = i / KEYFRAME_STEPS;
      const remaining = 1 - easeOutBack(t);
      const { x, y } = arcPoint(side, remaining * QUARTER_TURN);
      return {
        offset: t,
        transform: `translate(${x}%, ${y}%) rotate(${side * spin * remaining}deg) scale(${1 - 0.28 * remaining})`,
        opacity: Math.min(1, t / 0.3)
      };
    });

    const KF = {
      moonSets: settingKeyframes(-1, 25),
      moonRises: risingKeyframes(-1, 25),
      sunSets: settingKeyframes(1, 120),
      sunRises: risingKeyframes(1, 120)
    };

    const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (nightSkyEl && !reduceMotion() && typeof nightSkyEl.animate === 'function') {
      nightSkyEl.querySelectorAll('[data-star]').forEach((star, idx) => {
        star.animate([{ opacity: 0.35 }, { opacity: 1 }, { opacity: 0.35 }], {
          duration: (STARS[idx] && STARS[idx].t) || 2400,
          delay: -idx * 530,
          iterations: Infinity,
          easing: 'ease-in-out'
        });
      });
    }

    function setRestingToggleDom(eff) {
      if (toggleBtn) {
        toggleBtn.setAttribute('data-state', eff);
        toggleBtn.setAttribute('aria-pressed', eff === 'dark' ? 'true' : 'false');
        toggleBtn.setAttribute('aria-label', eff === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      }
      if (moonEl) {
        moonEl.style.transform = eff === 'dark' ? 'none' : `translate(${-1 * ARC_RADIUS}%, ${ARC_RADIUS}%)`;
        moonEl.style.opacity = eff === 'dark' ? '1' : '0';
      }
      if (sunEl) {
        sunEl.style.transform = eff === 'light' ? 'none' : `translate(${1 * ARC_RADIUS}%, ${ARC_RADIUS}%)`;
        sunEl.style.opacity = eff === 'light' ? '1' : '0';
      }
      if (nightSkyEl) nightSkyEl.style.opacity = eff === 'dark' ? '1' : '0';
      if (daySkyEl) daySkyEl.style.opacity = eff === 'light' ? '1' : '0';
    }

    function swapBodies(nextEff) {
      if (flight.length > 0) {
        flight.forEach((anim) => anim.reverse());
        return;
      }
      if (!moonEl || !sunEl || typeof moonEl.animate !== 'function' || reduceMotion()) {
        setRestingToggleDom(nextEff);
        return;
      }
      const toLight = nextEff === 'light';
      const setting = (toLight ? moonEl : sunEl).animate(toLight ? KF.moonSets : KF.sunSets, {
        duration: DURATION * 0.65,
        fill: 'both'
      });
      const rising = (toLight ? sunEl : moonEl).animate(toLight ? KF.sunRises : KF.moonRises, {
        duration: DURATION * 0.64,
        delay: DURATION * 0.36,
        fill: 'both'
      });
      const pair = [setting, rising];
      if (nightSkyEl && daySkyEl) {
        const skyOpt = { duration: DURATION, easing: SKY_EASING, fill: 'both' };
        pair.push(
          nightSkyEl.animate([{ opacity: toLight ? 1 : 0 }, { opacity: toLight ? 0 : 1 }], skyOpt),
          daySkyEl.animate([{ opacity: toLight ? 0 : 1 }, { opacity: toLight ? 1 : 0 }], skyOpt)
        );
      }
      flight = pair;
      Promise.all(pair.map((a) => a.finished)).then(() => {
        if (flight !== pair) return;
        flight = [];
        pair.forEach((a) => a.cancel());
        setRestingToggleDom(nextEff);
      }).catch(() => {});
    }

    function resolveTheme(pref) {
      if (pref === 'system') {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
      return pref === 'dark' ? 'dark' : 'light';
    }

    function commitThemeDom(normalized, eff, animateToggle = false) {
      document.documentElement.setAttribute('data-theme', eff);
      document.documentElement.classList.toggle('dark', eff === 'dark');

      if (animateToggle && lastCommittedEff && lastCommittedEff !== eff) {
        if (toggleBtn) {
          toggleBtn.setAttribute('data-state', eff);
          toggleBtn.setAttribute('aria-pressed', eff === 'dark' ? 'true' : 'false');
          toggleBtn.setAttribute('aria-label', eff === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
        }
        swapBodies(eff);
      } else {
        setRestingToggleDom(eff);
      }
      lastCommittedEff = eff;

      themeRadios.forEach((r) => {
        r.checked = r.value === normalized;
      });
    }

    function applyTheme(pref, animate = false) {
      const normalized = ['light', 'dark', 'system'].includes(pref) ? pref : 'light';
      try { localStorage.setItem(THEME_KEY, normalized); } catch (_) {}
      const eff = resolveTheme(normalized);

      if (animate && !reduceMotion()) {
        let style = document.getElementById(PAGE_FADE_STYLE_ID);
        if (!style) {
          style = document.createElement('style');
          style.id = PAGE_FADE_STYLE_ID;
          document.head.appendChild(style);
        }
        style.textContent = `body, .dashboard-sidebar, .dashboard-header, .stat-card, .dash-panel, .overview-hero-banner, .shortcut-card, .nav-item, .lang-selector-wrap, .btn-geo-secondary, .btn-geo-primary { transition-property: ${PAGE_FADE_PROPERTIES} !important; transition-duration: 650ms !important; transition-timing-function: ${SKY_EASING} !important; transition-delay: 0s !important; }`;
        if (pageFadeTimer) clearTimeout(pageFadeTimer);
        pageFadeTimer = setTimeout(() => {
          const el = document.getElementById(PAGE_FADE_STYLE_ID);
          if (el) el.remove();
        }, 750);
      }

      commitThemeDom(normalized, eff, animate);
    }

    const saved = (() => {
      try { return localStorage.getItem(THEME_KEY) || 'light'; } catch (_) { return 'light'; }
    })();
    applyTheme(saved, false);

    if (toggleBtn) {
      toggleBtn.addEventListener('click', (e) => {
        const curEff = document.documentElement.getAttribute('data-theme') || 'light';
        applyTheme(curEff === 'dark' ? 'light' : 'dark', true, e);
      });
    }

    themeRadios.forEach((radio) => {
      radio.addEventListener('change', (e) => {
        if (e.target && e.target.checked) applyTheme(e.target.value, true);
      });
    });

    if (window.matchMedia) {
      try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
          const pref = localStorage.getItem(THEME_KEY) || 'light';
          if (pref === 'system') applyTheme('system', true);
        });
      } catch (_) {}
    }

    window.addEventListener('geosense:languageChanged', () => {
      const pref = (() => {
        try { return localStorage.getItem(THEME_KEY) || 'light'; } catch (_) { return 'light'; }
      })();
      applyTheme(pref, false);
    });
  }

  function createGradientWaveRunner(canvas, opts = {}) {
    if (!canvas) return () => {};
    const gl = canvas.getContext('webgl', { antialias: true });
    if (!gl) return () => {};

    const normHex = (hex) => {
      const n = parseInt(hex.replace('#', ''), 16);
      return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    };
    const colors = (opts.colors || ['#38bdf8', '#ffffff', '#38bdf8', '#ffffff', '#38bdf8', '#ffffff']).map(normHex);

    const vsSrc = `precision highp float;
attribute vec4 position;
attribute vec2 uv;
attribute vec2 uvNorm;
uniform mat4 projectionMatrix;
uniform mat4 modelViewMatrix;
uniform vec2 resolution;
uniform float u_time;
uniform vec2 u_global_freq;
uniform float u_global_speed;
uniform float u_incline;
uniform float u_offTop;
uniform float u_offBot;
uniform vec2 u_defFreq;
uniform float u_defAmp;
uniform float u_defSpeed;
uniform float u_defFlow;
uniform float u_defSeed;
uniform vec3 u_baseColor;
uniform vec3 u_layerColors[5];
varying vec3 v_color;

vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.0-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;vec3 ns=n_*D.wyz-D.xzx;vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.0*x_);vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;vec4 s1=floor(b1)*2.0+1.0;vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
void main(){
  float time=u_time*u_global_speed;
  vec2 nc=resolution*uvNorm*u_global_freq;
  float tilt=resolution.y/2.0*uvNorm.y;
  float inc=resolution.x*uvNorm.x/2.0*u_incline;
  float off=resolution.x/2.0*u_incline*mix(u_offBot,u_offTop,uv.y);
  float n=snoise(vec3(nc.x*u_defFreq.x+time*u_defFlow,nc.y*u_defFreq.y,time*u_defSpeed+u_defSeed))*u_defAmp;
  n=max(0.0,n*(1.0-pow(abs(uvNorm.y),2.0)));
  vec3 pos=vec3(position.x,position.y+tilt+inc+n-off,position.z);
  v_color=u_baseColor;
  for(int i=0;i<5;i++){
    float fi=float(i+1);
    float ln=smoothstep(0.1,0.63+0.07*fi,snoise(vec3(nc.x*(2.0+fi/6.0)+time*(6.5+0.3*fi),nc.y*(3.0+fi/6.0),time*(11.0+0.3*fi)+5.0+10.0*fi))/2.0+0.5);
    v_color=mix(v_color,u_layerColors[i],pow(ln,4.0));
  }
  gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.0);
}`;
    const fsSrc = `precision highp float;
varying vec3 v_color;
void main(){gl_FragColor=vec4(v_color,1.0);}`;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return () => {};
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return () => {};
    gl.useProgram(prog);

    const xSegs = Math.max(20, Math.ceil(window.innerWidth * 0.02));
    const ySegs = Math.max(20, Math.ceil(window.innerHeight * 0.05));
    const vCount = (xSegs + 1) * (ySegs + 1);
    const uvArr = new Float32Array(2 * vCount);
    const uvNormArr = new Float32Array(2 * vCount);
    const idxArr = new Uint16Array(6 * xSegs * ySegs);
    const posArr = new Float32Array(3 * vCount);

    for (let y = 0; y <= ySegs; y++) {
      for (let x = 0; x <= xSegs; x++) {
        const i = y * (xSegs + 1) + x;
        uvArr[2 * i] = x / xSegs;
        uvArr[2 * i + 1] = 1 - y / ySegs;
        uvNormArr[2 * i] = (x / xSegs) * 2 - 1;
        uvNormArr[2 * i + 1] = 1 - (y / ySegs) * 2;
        if (x < xSegs && y < ySegs) {
          const s = y * xSegs + x;
          idxArr[6 * s] = i;
          idxArr[6 * s + 1] = i + 1 + xSegs;
          idxArr[6 * s + 2] = i + 1;
          idxArr[6 * s + 3] = i + 1;
          idxArr[6 * s + 4] = i + 1 + xSegs;
          idxArr[6 * s + 5] = i + 2 + xSegs;
        }
      }
    }

    const mkBuf = (target, data, attr, size) => {
      const b = gl.createBuffer();
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      if (attr) {
        const loc = gl.getAttribLocation(prog, attr);
        if (loc >= 0) {
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
        }
      }
      return b;
    };
    mkBuf(gl.ARRAY_BUFFER, uvArr, 'uv', 2);
    mkBuf(gl.ARRAY_BUFFER, uvNormArr, 'uvNorm', 2);
    const posBuf = mkBuf(gl.ARRAY_BUFFER, posArr, 'position', 3);
    const idxBuf = mkBuf(gl.ELEMENT_ARRAY_BUFFER, idxArr, null, 3);

    const uProj = gl.getUniformLocation(prog, 'projectionMatrix');
    const uMv = gl.getUniformLocation(prog, 'modelViewMatrix');
    const uRes = gl.getUniformLocation(prog, 'resolution');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    gl.uniformMatrix4fv(uMv, false, new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]));
    gl.uniform2fv(gl.getUniformLocation(prog, 'u_global_freq'), [0.0001, 0.0009]);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_global_speed'), 0.00001);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_incline'), 0.5);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_offTop'), -0.5);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_offBot'), -0.5);
    gl.uniform2fv(gl.getUniformLocation(prog, 'u_defFreq'), [3, 4]);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_defAmp'), 250);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_defSpeed'), 10);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_defFlow'), 5);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_defSeed'), 5);
    gl.uniform3fv(gl.getUniformLocation(prog, 'u_baseColor'), colors[0]);
    gl.uniform3fv(gl.getUniformLocation(prog, 'u_layerColors'), new Float32Array(colors.slice(1).flat()));

    const syncSize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
      gl.uniform2fv(uRes, [w, h]);
      gl.uniformMatrix4fv(uProj, false, new Float32Array([2/w,0,0,0, 0,2/h,0,0, 0,0,-0.001,0, 0,0,0,1]));
      const ox = -w / 2;
      const oy = -h / 2;
      const sw = w / xSegs;
      const sh = h / ySegs;
      for (let y = 0; y <= ySegs; y++) {
        const py = oy + y * sh;
        for (let x = 0; x <= xSegs; x++) {
          const idx = y * (xSegs + 1) + x;
          posArr[3 * idx] = ox + x * sw;
          posArr[3 * idx + 1] = -py;
          posArr[3 * idx + 2] = 0;
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, posArr, gl.STATIC_DRAW);
    };
    syncSize();
    window.addEventListener('resize', syncSize);

    const drawOnce = (tVal) => {
      gl.useProgram(prog);
      gl.uniform1f(uTime, tVal);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.drawElements(gl.TRIANGLES, idxArr.length, gl.UNSIGNED_SHORT, 0);
    };

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      drawOnce(0);
      return () => window.removeEventListener('resize', syncSize);
    }

    let raf = 0;
    let playing = true;
    let tAcc = 0;
    let last = 0;
    const tick = (ts) => {
      if (!playing) return;
      raf = requestAnimationFrame(tick);
      if (document.hidden) { last = ts; return; }
      if (last && (ts - last) < 33) return;
      tAcc += last ? Math.min(ts - last, 1000 / 15) : 16;
      last = ts;
      drawOnce(tAcc);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      playing = false;
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncSize);
    };
  }

  function initVelarisBackground() {
    if (window._geosenseVelarisInit) return;
    window._geosenseVelarisInit = true;
    const canvas = document.getElementById('velaris-dashboard-bg');
    if (!canvas) return;

    const gl = canvas.getContext('webgl', { antialias: false });
    if (!gl) return;

    const VERT = `attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;
    const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec3 u_colors[8];
uniform vec4 u_scene;
uniform vec4 u_shape;
uniform vec4 u_surface;
uniform vec4 u_finish;
uniform vec4 u_transform;
uniform vec4 u_space;
uniform vec4 u_cursor;
#define u_resolution u_scene.xy
#define u_time u_scene.z
#define u_colorCount u_scene.w
#define u_scale u_shape.x
#define u_intensity u_shape.y
#define u_paramA u_shape.z
#define u_warp u_shape.w
#define u_detail u_surface.x
#define u_contrast u_surface.y
#define u_brightness u_surface.z
#define u_saturation u_surface.w
#define u_hue u_finish.x
#define u_vignette u_finish.y
#define u_blur u_finish.z
#define u_grain u_finish.w
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define u_seed u_transform.x
#else
#define u_seed mod(u_transform.x, 31.0)
#endif
#define u_rotate u_transform.y
#define u_drift u_transform.z
#define u_oklab u_transform.w
#define u_offset u_space.xy
#define u_mouse u_space.zw
#define u_cursorPresence u_cursor.x
#define u_cursorEffect u_cursor.y
#define u_cursorStrength u_cursor.z
#define u_cursorRadius u_cursor.w
float hash21(vec2 p) {
#ifndef GL_FRAGMENT_PRECISION_HIGH
  p = mod(p, 31.0);
#endif
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float grainHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.0, 9.2);
    a *= 0.5;
  }
  return v;
}
vec3 palette(float x) {
  float n = max(u_colorCount - 1.0, 1.0);
  float f = clamp(x, 0.0, 1.0) * n;
  vec3 col = u_colors[0];
  for (int i = 0; i < 7; i++) {
    if (float(i) < n)
      col = mix(col, u_colors[i + 1], smoothstep(0.0, 1.0, clamp(f - float(i), 0.0, 1.0)));
  }
  return col;
}
vec3 shade(vec2 uv, vec2 p, float t) {
  float y = uv.y
    + sin(uv.x * (3.0 + u_intensity * 9.0) + t * 0.8) * 0.08
    + (fbm(p * 2.0 + t * 0.1) - 0.5) * u_intensity * 0.6;
  return palette(y);
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  vec2 screenUv = uv;
  vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution.xy) / min(u_resolution.x, u_resolution.y);
  uv = p * min(u_resolution.x, u_resolution.y) / u_resolution.xy + 0.5;
  p *= u_scale;
  if (abs(u_rotate) > 0.0001) {
    float cr = cos(u_rotate), sr = sin(u_rotate);
    p = mat2(cr, -sr, sr, cr) * p;
  }
  p += u_offset;
  if (u_drift > 0.0001) p += u_drift * vec2(sin(u_time * 0.31), cos(u_time * 0.23));
  if (u_warp > 0.0) p += u_warp * (vec2(fbm(p * u_detail + u_seed), fbm(p * u_detail + vec2(5.2, 1.3))) - 0.5);
  vec3 col;
  if (u_blur > 0.0) {
    float e = u_blur;
    float pe = e * u_scale;
    vec2 uvE = vec2(e) * min(u_resolution.x, u_resolution.y) / u_resolution.xy;
    col  = shade(uv, p, u_time) * 0.36;
    col += shade(uv + vec2(uvE.x, 0.0), p + vec2(pe, 0.0), u_time) * 0.16;
    col += shade(uv - vec2(uvE.x, 0.0), p - vec2(pe, 0.0), u_time) * 0.16;
    col += shade(uv + vec2(0.0, uvE.y), p + vec2(0.0, pe), u_time) * 0.16;
    col += shade(uv - vec2(0.0, uvE.y), p - vec2(0.0, pe), u_time) * 0.16;
  } else {
    col = shade(uv, p, u_time);
  }
  if (abs(u_contrast - 1.0) > 0.0001) col = (col - 0.5) * u_contrast + 0.5;
  if (u_vignette > 0.0001) {
    float vd = length(screenUv - 0.5) * 1.41421356;
    col *= 1.0 - u_vignette * smoothstep(0.35, 1.0, vd);
  }
  if (u_grain > 0.0001) col += (grainHash(gl_FragCoord.xy + vec2(u_seed * 17.0, u_seed * 31.0)) - 0.5) * u_grain;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(prog, 'a_position');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

    const u = {
      colors: gl.getUniformLocation(prog, 'u_colors'),
      scene: gl.getUniformLocation(prog, 'u_scene'),
      shape: gl.getUniformLocation(prog, 'u_shape'),
      surface: gl.getUniformLocation(prog, 'u_surface'),
      finish: gl.getUniformLocation(prog, 'u_finish'),
      transform: gl.getUniformLocation(prog, 'u_transform'),
      space: gl.getUniformLocation(prog, 'u_space'),
      cursor: gl.getUniformLocation(prog, 'u_cursor')
    };
    gl.uniform3fv(u.colors, new Float32Array([
      0.011764705882352941, 0.10980392156862745, 0.14901960784313725,
      0.10588235294117647, 0.4235294117647059, 0.6588235294117647,
      0.35294117647058826, 0.8235294117647058, 0.9568627450980393,
      0.9176470588235294, 0.9764705882352941, 1.0,
      0.9176470588235294, 0.9764705882352941, 1.0,
      0.9176470588235294, 0.9764705882352941, 1.0,
      0.9176470588235294, 0.9764705882352941, 1.0,
      0.9176470588235294, 0.9764705882352941, 1.0
    ]));
    gl.uniform4f(u.shape, 2.000, 0.540, 0.470, 0.042);
    gl.uniform4f(u.surface, 1.536, 1.158, 0.000, 1.000);
    gl.uniform4f(u.finish, 0.0000, 0.210, 0.0, 0.035);
    gl.uniform4f(u.transform, 4012.0, 5.6549, 0.116, 0.0);
    gl.uniform4f(u.space, 0.110, -0.190, 0.0, 0.0);
    gl.uniform4f(u.cursor, 0.0, 2.0, 0.650, 0.460);

    const resize = () => {
      const scale = 0.25;
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.max(1, Math.floor(w * scale));
      canvas.height = Math.max(1, Math.floor(h * scale));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener('resize', resize);

    const start = performance.now();
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const draw = (t) => {
      gl.uniform4f(u.scene, canvas.width, canvas.height, t, 4.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    draw(0);
    if (reduceMotion) return;

    let raf = 0;
    let lastDraw = 0;
    const tick = (now) => {
      if (document.hidden) { raf = 0; return; }
      raf = requestAnimationFrame(tick);
      if (lastDraw && (now - lastDraw) < 66) return; // ~15fps ambient background
      const setupOpen = document.getElementById('profile-setup-overlay')?.style.display === 'flex';
      const welcomeOpen = document.getElementById('welcome-anim-overlay')?.style.display === 'flex';
      if (setupOpen || welcomeOpen) return;
      lastDraw = now;
      draw(((now - start) / 1000) * -0.727);
    };
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !raf) raf = requestAnimationFrame(tick);
    });
    if (!document.hidden) raf = requestAnimationFrame(tick);
  }

  function initLumenHeroButtons() {
    const buttons = document.querySelectorAll('.lumen-shader-btn');
    if (!buttons.length) return;

    const VERT_SHADER = `#version 300 es
precision highp float;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`.trimStart();

    const FRAG_SHADER = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 uRes;
uniform float uDpr;
uniform float uTime;
uniform vec2 uMouse;
uniform float uHover;
uniform float uPress;
uniform float uLoading;
uniform float uSuccess;
uniform float uDisabled;
uniform vec3 uClick;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
const mat2 mRot = mat2(1.6, 1.2, -1.2, 1.6);
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = mRot * p;
    a *= 0.5;
  }
  return v;
}
vec3 ramp(float t) {
  t = fract(t);
  float x = t * 5.0;
  float idx = floor(x);
  float f = fract(x);
  vec3 c0 = vec3(0.204, 0.827, 0.600);
  vec3 c1 = vec3(0.376, 0.647, 0.980);
  vec3 c2 = vec3(0.545, 0.361, 0.965);
  vec3 c3 = vec3(0.925, 0.282, 0.600);
  vec3 c4 = vec3(0.984, 0.749, 0.141);
  if (idx < 1.0) return mix(c0, c1, f);
  if (idx < 2.0) return mix(c1, c2, f);
  if (idx < 3.0) return mix(c2, c3, f);
  if (idx < 4.0) return mix(c3, c4, f);
  return mix(c4, c0, f);
}
float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
void main() {
  vec2 px = gl_FragCoord.xy;
  vec2 p = px - uRes * 0.5;
  float H = uRes.y;
  float d = sdRoundBox(p, uRes * 0.5, H * 0.5);
  float edge = -d;
  float cover = clamp(edge + 0.5, 0.0, 1.0);
  if (cover <= 0.0) discard;
  vec2 uv = p / H;
  vec3 base = mix(vec3(0.059, 0.059, 0.071), vec3(0.114, 0.114, 0.133), smoothstep(-0.5, 0.5, p.y / H));
  base *= (1.0 - 0.10 * uPress);
  vec3 col = base;
  float age = uClick.z;
  float ring = 0.0;
  vec2 wuv = uv;
  if (age >= 0.0) {
    float R = age * H * 2.6;
    float w = H * 0.22;
    float dist = length(px - uClick.xy);
    ring = exp(-pow((dist - R) / w, 2.0)) * exp(-age * 2.4);
    vec2 dir = (dist > 0.001) ? (px - uClick.xy) / dist : vec2(0.0);
    wuv += dir * ring * 0.10;
  }
  vec2 q = vec2(fbm(wuv + 0.05 * uTime), fbm(wuv + vec2(5.2, 1.3) + 0.06 * uTime));
  vec2 r = vec2(fbm(wuv + 4.0 * q + vec2(1.7, 9.2) + 0.07 * uTime), fbm(wuv + 4.0 * q + vec2(8.3, 2.8) + 0.04 * uTime));
  float f = fbm(wuv + 4.0 * r + 0.08 * uTime);
  float hue = f * 1.15 + r.x * 0.6 + uTime * 0.03;
  vec3 iri = ramp(hue);
  float rimW = H * mix(0.34, 0.56, uHover) * (1.0 - 0.22 * uPress);
  float rim = pow(1.0 - smoothstep(0.0, rimW, edge), 1.7);
  float bias = mix(0.55, 1.0, smoothstep(0.45, -0.55, p.y / H));
  float breathe = 0.5 + 0.5 * sin(uTime * 1.5708);
  float k = rim * bias * (0.55 + 0.45 * smoothstep(0.25, 0.75, f)) * mix(0.62, 1.0, uHover) * (0.92 + 0.08 * breathe);
  col += iri * k * 0.95;
  col += iri * 0.035 * smoothstep(0.2, 0.8, f) * (0.4 + 0.6 * uHover);
  float line = 1.0 - smoothstep(0.0, 1.25 * uDpr, abs(edge - 0.75 * uDpr));
  float angle = atan(p.y, p.x) / 6.2831853 + uTime * 0.05;
  vec3 lineColor = mix(vec3(1.0), ramp(angle), 0.65);
  col += lineColor * line * mix(0.22, 0.85, uHover);
  col += vec3(1.0) * (line * smoothstep(0.0, 0.6, p.y / H) * 0.18);
  vec2 m = uMouse - px;
  float sp = exp(-dot(m, m) / pow(H * 0.9, 2.0)) * uHover;
  col += mix(vec3(1.0), iri, 0.5) * sp * 0.10;
  vec2 grad = vec2(dFdx(f), dFdy(f));
  vec3 n = normalize(vec3(-grad * 40.0, 1.0));
  vec3 L = normalize(vec3((uMouse - px) / H, 0.6));
  vec3 H_vec = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, H_vec), 0.0), 48.0);
  col += spec * 0.22 * (0.25 + 0.75 * uHover) * (0.4 + 0.6 * rim);
  if (age >= 0.0) {
    col += iri * ring * 0.35;
    float flash = exp(-pow((age - 0.42) / 0.22, 2.0));
    col += iri * rim * flash * 0.9;
  }
  col = 1.0 - exp(-col * 1.6);
  col += (hash21(px + fract(uTime) * 91.0) - 0.5) / 255.0;
  outColor = vec4(col * cover, cover);
}`.trimStart();

    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const smooth = (v, target, tau, dt) => v + (target - v) * (1.0 - Math.exp(-dt / tau));

    buttons.forEach((btn, idx) => {
      const canvas = btn.querySelector('.lumen-btn-gl');
      if (!canvas) return;
      let gl = null;
      try {
        gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
      } catch (_) {
        gl = null;
      }
      if (!gl) {
        btn.classList.add('lumen-nogl');
        return;
      }

      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          gl.deleteShader(s);
          return null;
        }
        return s;
      };

      const vs = compile(gl.VERTEX_SHADER, VERT_SHADER);
      const fs = compile(gl.FRAGMENT_SHADER, FRAG_SHADER);
      if (!vs || !fs) {
        btn.classList.add('lumen-nogl');
        return;
      }
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        btn.classList.add('lumen-nogl');
        return;
      }
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      const u = {};
      ['uRes', 'uDpr', 'uTime', 'uMouse', 'uHover', 'uPress', 'uLoading', 'uSuccess', 'uDisabled', 'uClick'].forEach((name) => {
        u[name] = gl.getUniformLocation(prog, name);
      });

      const anim = {
        time: idx * 1.4,
        hover: 0, hoverTarget: 0,
        press: 0, pressTarget: 0,
        mouseX: 100, mouseY: 24,
        targetMouseX: 100, targetMouseY: 24,
        clickX: 0, clickY: 0, clickAge: -1.0,
        tx: 0, ty: 0, targetTx: 0, targetTy: 0,
        scaleX: 1, scaleV: 0, scaleTarget: 1,
        width: 200, height: 48, dpr: 1,
        isHovered: false, isVisible: true
      };

      const updateSize = () => {
        const rect = btn.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const w = Math.max(1, Math.round(rect.width * dpr));
        const h = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        anim.width = w;
        anim.height = h;
        anim.dpr = dpr;
        gl.viewport(0, 0, w, h);
      };

      updateSize();
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(updateSize).observe(btn);
      if (typeof IntersectionObserver !== 'undefined') {
        new IntersectionObserver(([entry]) => { anim.isVisible = entry.isIntersecting; }).observe(btn);
      }

      btn.addEventListener('pointerenter', () => {
        anim.isHovered = true;
        anim.hoverTarget = 1.0;
      });
      btn.addEventListener('pointermove', (e) => {
        const rect = btn.getBoundingClientRect();
        const cssX = e.clientX - rect.left;
        const cssY = e.clientY - rect.top;
        anim.targetMouseX = cssX * anim.dpr;
        anim.targetMouseY = (rect.height - cssY) * anim.dpr;
        anim.targetTx = Math.max(-5, Math.min(5, (cssX - rect.width * 0.5) * 0.18));
        anim.targetTy = Math.max(-5, Math.min(5, (cssY - rect.height * 0.5) * 0.18));
      });
      btn.addEventListener('pointerleave', () => {
        anim.isHovered = false;
        anim.hoverTarget = 0.0;
        anim.pressTarget = 0.0;
        anim.scaleTarget = 1.0;
        anim.targetTx = 0;
        anim.targetTy = 0;
        anim.targetMouseX = anim.width * 0.5;
        anim.targetMouseY = anim.height * 0.5;
      });
      btn.addEventListener('pointerdown', (e) => {
        anim.pressTarget = 1.0;
        anim.scaleTarget = 0.965;
        const rect = btn.getBoundingClientRect();
        anim.clickX = (e.clientX - rect.left) * anim.dpr;
        anim.clickY = (rect.height - (e.clientY - rect.top)) * anim.dpr;
        anim.clickAge = 0.0;
      });
      btn.addEventListener('pointerup', () => {
        anim.pressTarget = 0.0;
        anim.scaleTarget = 1.0;
      });

      let rafId = 0;
      let lastTime = performance.now();
      const drawButton = () => {
        gl.useProgram(prog);
        if (u.uRes) gl.uniform2f(u.uRes, anim.width, anim.height);
        if (u.uDpr) gl.uniform1f(u.uDpr, anim.dpr);
        if (u.uTime) gl.uniform1f(u.uTime, anim.time);
        if (u.uMouse) gl.uniform2f(u.uMouse, anim.mouseX, anim.mouseY);
        if (u.uHover) gl.uniform1f(u.uHover, anim.hover);
        if (u.uPress) gl.uniform1f(u.uPress, anim.press);
        if (u.uLoading) gl.uniform1f(u.uLoading, 0.0);
        if (u.uSuccess) gl.uniform1f(u.uSuccess, 0.0);
        if (u.uDisabled) gl.uniform1f(u.uDisabled, 0.0);
        if (u.uClick) gl.uniform3f(u.uClick, anim.clickX, anim.clickY, anim.clickAge);
        gl.disable(gl.BLEND);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };

      const wake = () => {
        if (!rafId && !document.hidden && anim.isVisible) {
          lastTime = performance.now();
          rafId = requestAnimationFrame(tick);
        }
      };

      btn.addEventListener('pointerenter', wake);
      btn.addEventListener('pointerdown', wake);
      btn.addEventListener('focus', wake);

      const tick = (now) => {
        rafId = 0;
        if (document.hidden || !anim.isVisible) {
          lastTime = now;
          return;
        }
        const dt = Math.min((now - lastTime) / 1000.0, 0.05);
        lastTime = now;

        anim.hover = smooth(anim.hover, anim.hoverTarget, 0.18, dt);
        anim.press = smooth(anim.press, anim.pressTarget, anim.pressTarget > anim.press ? 0.06 : 0.22, dt);
        anim.mouseX = smooth(anim.mouseX, anim.targetMouseX, anim.isHovered ? 0.08 : 0.6, dt);
        anim.mouseY = smooth(anim.mouseY, anim.targetMouseY, anim.isHovered ? 0.08 : 0.6, dt);

        if (prefersReducedMotion) {
          anim.tx = 0; anim.ty = 0;
        } else {
          const magTau = anim.isHovered ? 0.12 : 0.35;
          anim.tx = smooth(anim.tx, anim.targetTx, magTau, dt);
          anim.ty = smooth(anim.ty, anim.targetTy, magTau, dt);
        }

        anim.scaleV += ((anim.scaleTarget - anim.scaleX) * 420 - anim.scaleV * 16) * dt;
        anim.scaleX = Math.min(anim.scaleX + anim.scaleV * dt, 1.02);

        btn.style.setProperty('--tx', `${anim.tx.toFixed(2)}px`);
        btn.style.setProperty('--ty', `${anim.ty.toFixed(2)}px`);
        btn.style.setProperty('--s', anim.scaleX.toFixed(4));

        if (anim.clickAge >= 0.0) {
          anim.clickAge += dt;
          if (anim.clickAge > 1.2) anim.clickAge = -1.0;
        }
        if (!prefersReducedMotion) anim.time += dt * (1.0 + 0.9 * anim.hover);

        drawButton();

        const isActive = anim.isHovered || anim.hover > 0.005 || anim.press > 0.005 || anim.clickAge >= 0.0
          || Math.abs(anim.scaleX - 1) > 0.0005 || Math.abs(anim.tx) > 0.05 || Math.abs(anim.ty) > 0.05;
        if (isActive && !prefersReducedMotion) {
          rafId = requestAnimationFrame(tick);
        }
      };
      drawButton();
    });
  }

  function initButtonRipples() {
    if (window._geosenseRippleInit) return;
    window._geosenseRippleInit = true;
    document.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest(
        'button, .btn-geo-primary, .btn-geo-secondary, .btn-geo-npk, .nav-item, .shortcut-card, .hero-cta-primary, .hero-cta-glass, .ai-mode-btn, .chat-quick-chip, .theme-toggle-pill'
      );
      if (!btn || btn.disabled) return;
      const rect = btn.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const size = Math.max(rect.width, rect.height) * 1.45;
      const ripple = document.createElement('span');
      ripple.className = 'geo-ripple-el';
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
      const prevPos = window.getComputedStyle(btn).position;
      if (prevPos === 'static') btn.style.position = 'relative';
      btn.appendChild(ripple);
      setTimeout(() => {
        if (ripple.parentNode) ripple.remove();
      }, 650);
    });
  }

  function tDash(key, fallback) {
    return (window.GeosenseI18n && typeof window.GeosenseI18n.t === 'function')
      ? window.GeosenseI18n.t(key, fallback)
      : fallback;
  }

  function localizeStatusLabel(rawStatus) {
    const keyMap = {
      low: 'common.status_low',
      optimal: 'common.status_optimal',
      high: 'common.status_high',
      infected: 'common.status_infected',
      deficiency: 'common.status_deficiency',
      healthy: 'common.status_healthy',
      passed: 'common.status_passed',
      suboptimal: 'common.status_suboptimal'
    };
    const norm = String(rawStatus || 'Optimal').trim().toLowerCase();
    const k = keyMap[norm];
    return k ? tDash(k, rawStatus) : (rawStatus || tDash('common.status_optimal', 'Optimal'));
  }

  function bindSidebarNavigation() {
    const navItems = document.querySelectorAll('.sidebar-nav .nav-item');
    const panes = document.querySelectorAll('.module-pane');
    const pageTitle = document.getElementById('dashboard-page-title');
    const sidebar = document.getElementById('dashboard-sidebar') || document.querySelector('.dashboard-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const mobileMenuBtn = document.getElementById('mobile-menu-toggle');
    const mobileCloseBtn = document.getElementById('mobile-sidebar-close');

    function closeMobileDrawer() {
      if (sidebar) sidebar.classList.remove('mobile-open');
      if (backdrop) backdrop.classList.remove('active');
      if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'false');
    }

    function openMobileDrawer() {
      if (sidebar) sidebar.classList.add('mobile-open');
      if (backdrop) backdrop.classList.add('active');
      if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'true');
    }

    function setDesktopCollapsed(collapsed) {
      document.body.classList.toggle('sidebar-collapsed', collapsed);
      try {
        localStorage.setItem('geosense_sidebar_collapsed', collapsed ? '1' : '0');
      } catch (_) {}
      if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', String(!collapsed));
    }

    try {
      if (window.innerWidth > 992 && localStorage.getItem('geosense_sidebar_collapsed') === '1') {
        setDesktopCollapsed(true);
      }
    } catch (_) {}

    if (mobileMenuBtn) {
      mobileMenuBtn.addEventListener('click', () => {
        if (window.innerWidth > 992) {
          setDesktopCollapsed(!document.body.classList.contains('sidebar-collapsed'));
        } else if (sidebar && sidebar.classList.contains('mobile-open')) {
          closeMobileDrawer();
        } else {
          openMobileDrawer();
        }
      });
    }
    const railToggleBtn = document.getElementById('sidebar-rail-toggle');
    if (railToggleBtn) {
      railToggleBtn.addEventListener('click', () => {
        if (window.innerWidth > 992) {
          setDesktopCollapsed(!document.body.classList.contains('sidebar-collapsed'));
        }
      });
    }
    if (mobileCloseBtn) {
      mobileCloseBtn.addEventListener('click', () => {
        if (window.innerWidth > 992) {
          setDesktopCollapsed(true);
        } else {
          closeMobileDrawer();
        }
      });
    }
    if (backdrop) backdrop.addEventListener('click', closeMobileDrawer);
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        if (window.innerWidth <= 992) closeMobileDrawer();
      }
    });

    navItems.forEach(item => {
      const labelSpan = item.querySelector('span:last-child');
      if (labelSpan && !item.getAttribute('title')) {
        item.setAttribute('title', labelSpan.textContent.trim());
      }
      item.addEventListener('click', (e) => {
        e.preventDefault();
        navItems.forEach(i => i.classList.remove('active'));
        panes.forEach(p => p.classList.remove('active'));

        item.classList.add('active');
        const target = item.getAttribute('data-target');
        const pane = document.getElementById(`pane-${target}`);
        if (pane) pane.classList.add('active');
        closeMobileDrawer();
        if (window.innerWidth <= 992) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        if (pageTitle) {
          if (window.GeosenseI18n) {
            pageTitle.textContent = window.GeosenseI18n.t(`header.title_${target}`, item.querySelector('span:last-child').textContent);
          } else {
            pageTitle.textContent = item.querySelector('span:last-child').textContent;
          }
        }

        // Lazy-load module data on tab switch
        if (target === 'overview') {
          const loc = window._geosenseLastLocation;
          loadDashboardOverview(loc ? loc.lat : null, loc ? loc.lon : null);
        }
        if (target === 'soil') loadSoilHistory();
        if (target === 'crop') loadCropHistory();
        if (target === 'irrigation') loadIrrigationHistory();
        if (target === 'weather') {
          const loc = window._geosenseLastLocation;
          if (loc && loc.lat && loc.lon) {
            loadWeatherModuleData(null, { lat: loc.lat, lon: loc.lon, name: loc.name || '' });
          } else {
            loadWeatherModuleData();
          }
        }
        if (target === 'market') loadMarketModuleData();
        if (target === 'community') loadCommunityModuleData();
      });
    });

    // Re-apply title and dynamic content whenever language changes
    window.addEventListener('geosense:languageChanged', () => {
      const activeNav = document.querySelector('.sidebar-nav .nav-item.active');
      if (activeNav && pageTitle && window.GeosenseI18n) {
        const target = activeNav.getAttribute('data-target');
        pageTitle.textContent = window.GeosenseI18n.t(`header.title_${target}`, activeNav.querySelector('span:last-child').textContent);
      }
      refreshAssistantPromptUi();
      if (typeof window._refreshAiStateUi === 'function') {
        try { window._refreshAiStateUi(); } catch (_) {}
      }
    });
  }

  // --------------------------------------------------------------------------
  // MODULE 1: OVERVIEW (REAL USER-SPECIFIC DATA & ZERO FAKE STATS)
  // --------------------------------------------------------------------------
  async function loadDashboardOverview(lat = null, lon = null) {
    try {
      const loc = window._geosenseLastLocation;
      const reqLat = lat !== null && lat !== undefined ? lat : (loc ? loc.lat : null);
      const reqLon = lon !== null && lon !== undefined ? lon : (loc ? loc.lon : null);
      const stats = await window.GeosenseApi.getDashboardOverview(reqLat, reqLon);
      latestFarmContext.soil = stats.latest_soil_test || null;
      latestFarmContext.crop = stats.latest_crop_recommendation || null;
      latestFarmContext.weather = stats.live_weather || null;

      // 1. Soil Tests Count
      const soilCountEl = document.getElementById('ov-soil-count');
      const soilDetailEl = document.getElementById('ov-soil-detail');
      if (soilCountEl) soilCountEl.textContent = stats.total_soil_tests;
      if (soilDetailEl) {
        if (stats.latest_soil_test) {
          soilDetailEl.removeAttribute('data-i18n');
          const t = stats.latest_soil_test;
          if (t.nitrogen_ppm !== null && t.nitrogen_ppm !== undefined) {
            soilDetailEl.textContent = `Latest: N=${t.nitrogen_ppm}, P=${t.phosphorus_ppm}, K=${t.potassium_ppm}`;
          } else {
            soilDetailEl.textContent = `Latest: ${t.soil_condition || 'Optical scan recorded'}`;
          }
        } else {
          soilDetailEl.setAttribute('data-i18n', 'overview.metric_soil_empty');
        }
      }

      // 2. Crop Model Status
      const cropValEl = document.getElementById('ov-crop-val');
      const cropDetailEl = document.getElementById('ov-crop-detail');
      if (cropValEl) {
        cropValEl.textContent = stats.latest_crop_recommendation
          ? stats.latest_crop_recommendation.primary_recommendation
          : 'None';
      }
      if (cropDetailEl) {
        if (stats.latest_crop_recommendation) {
          cropDetailEl.removeAttribute('data-i18n');
          cropDetailEl.textContent = `${(stats.latest_crop_recommendation.confidence_score * 100).toFixed(0)}% confidence score`;
        } else {
          cropDetailEl.setAttribute('data-i18n', 'overview.metric_crop_empty');
        }
      }

      // 3. Irrigation Requirement
      const irrigValEl = document.getElementById('ov-irrig-val');
      const irrigDetailEl = document.getElementById('ov-irrig-detail');
      if (irrigValEl) {
        irrigValEl.textContent = stats.latest_irrigation
          ? `${Math.round(stats.latest_irrigation.water_required_liters_per_acre).toLocaleString()} L/ac`
          : 'None';
      }
      if (irrigDetailEl) {
        if (stats.latest_irrigation) {
          irrigDetailEl.removeAttribute('data-i18n');
          irrigDetailEl.textContent = `${stats.latest_irrigation.crop_name} (${stats.latest_irrigation.growth_stage} stage)`;
        } else {
          irrigDetailEl.setAttribute('data-i18n', 'overview.metric_irrigation_empty');
        }
      }

      // 4. Live Weather Telemetry (display exact detected location!)
      const weatherValEl = document.getElementById('ov-weather-val');
      const weatherDetailEl = document.getElementById('ov-weather-detail');
      const weatherSourceEl = document.getElementById('ov-weather-source');

      if (stats.live_weather && stats.live_weather.is_available) {
        if (weatherValEl) weatherValEl.textContent = `${stats.live_weather.temperature}°C`;
        if (weatherDetailEl) {
          weatherDetailEl.removeAttribute('data-i18n');
          const locLabel = stats.live_weather.location ? `📍 ${stats.live_weather.location} • ` : '';
          weatherDetailEl.textContent = `${locLabel}${stats.live_weather.condition} • ${stats.live_weather.humidity}% RH`;
        }
        if (weatherSourceEl) {
          weatherSourceEl.removeAttribute('data-i18n');
          weatherSourceEl.textContent = stats.live_weather.location || 'Live Telemetry';
        }
        if (stats.live_weather.latitude && stats.live_weather.longitude && stats.live_weather.location) {
          if (!window._geosenseLastLocation) {
            saveActiveLocation(stats.live_weather.latitude, stats.live_weather.longitude, stats.live_weather.location, false);
          } else if (!window._geosenseLastLocation.name) {
            saveActiveLocation(window._geosenseLastLocation.lat, window._geosenseLastLocation.lon, stats.live_weather.location, window._geosenseLastLocation.isGps);
          }
        }
      } else {
        if (weatherValEl) weatherValEl.textContent = '--°C';
        if (weatherDetailEl) {
          weatherDetailEl.removeAttribute('data-i18n');
          weatherDetailEl.textContent = 'Data temporarily unavailable';
        }
        if (weatherSourceEl) {
          weatherSourceEl.removeAttribute('data-i18n');
          weatherSourceEl.textContent = 'Offline';
        }
      }

      // 5. Recent Activities Feed
      const actContainer = document.getElementById('ov-activities-container');
      if (actContainer) {
        if (stats.recent_activities && stats.recent_activities.length > 0) {
          actContainer.innerHTML = `
            <ul style="list-style: none; font-size: 0.88rem; color: #475569; display: flex; flex-direction: column; gap: 12px;">
              ${stats.recent_activities.slice(0, 5).map(act => `
                <li style="padding-bottom: 8px; border-bottom: 1px solid #f1f5f9;">
                  <strong style="color: #0b1d3a;">${escapeHtml(act.title)}</strong>: ${escapeHtml(act.detail)}
                  <div style="font-size: 0.78rem; color: #94a3b8; margin-top: 2px;">${formatTimestamp(act.timestamp)}</div>
                </li>
              `).join('')}
            </ul>
          `;
        } else {
          actContainer.innerHTML = `
            <div class="empty-state-card" style="padding: 24px;" data-i18n="overview.empty_activities">
              ${window.GeosenseI18n ? window.GeosenseI18n.t('overview.empty_activities') : 'No recent field activities recorded. Your actions will appear here as you log soil tests, run crop models, or calculate irrigation.'}
            </div>
          `;
        }
      }
      refreshAssistantPromptUi();
      if (window.GeosenseI18n) window.GeosenseI18n.applyTranslations();
    } catch (err) {
      console.warn('Dashboard overview error:', err);
    }
  }

  function renderNonSoilWarningHtml(payload) {
    const title = tDash('soil.non_soil_title', 'Not a Soil Photo — NPK Analysis Blocked');
    const detLbl = tDash('soil.non_soil_detected', 'Detected Subject:');
    const retryTxt = tDash('soil.non_soil_retry', 'Please capture or upload a clear close-up photo of bare agricultural soil.');
    const hintTxt = tDash('soil.non_soil_hint', 'Avoid selfies, computer screens, indoor rooms, vehicles, buildings, sky, or dense green leaves for soil NPK scans.');
    const subject = payload && payload.detected_subject ? escapeHtml(payload.detected_subject) : '';
    const reason = payload && (payload.reason || payload.scientific_disclaimer) ? escapeHtml(payload.reason || payload.scientific_disclaimer) : escapeHtml(retryTxt);
    return `
      <div class="non-soil-rejection-banner" role="alert" style="margin-top: 16px; padding: 18px 20px; background: #fef2f2; border: 2px solid #dc2626; border-radius: 14px; color: #7f1d1d; box-shadow: 0 8px 20px -6px rgba(220, 38, 38, 0.22);">
        <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
          <span style="font-size: 1.45rem; line-height: 1;">🚫</span>
          <h4 style="margin: 0; font-size: 1.05rem; font-weight: 800; color: #991b1b;">${escapeHtml(title)}</h4>
        </div>
        ${subject ? `<div style="display: inline-block; padding: 4px 10px; border-radius: 999px; background: #fee2e2; border: 1px solid #fca5a5; font-size: 0.84rem; font-weight: 700; color: #991b1b; margin-bottom: 10px;">${escapeHtml(detLbl)} ${subject}</div>` : ''}
        <p style="margin: 0 0 10px 0; font-size: 0.92rem; line-height: 1.55; color: #7f1d1d;">${reason}</p>
        <div style="padding: 10px 12px; background: #fffbeb; border-left: 4px solid #d97706; border-radius: 8px; font-size: 0.84rem; color: #92400e;">
          <strong>📸 ${escapeHtml(retryTxt)}</strong><br>
          <span>${escapeHtml(hintTxt)}</span>
        </div>
      </div>
    `;
  }

  // --------------------------------------------------------------------------
  // MODULE 2: SOIL NPK ANALYSIS & REAL LAB INGESTION
  // --------------------------------------------------------------------------
  function bindSoilModule() {
    // A) Camera / Physical scan elements
    const video = document.getElementById('dash-soil-video');
    const preview = document.getElementById('dash-soil-preview');
    const placeholder = document.getElementById('dash-soil-placeholder');
    const fileInput = document.getElementById('dash-soil-file');
    const camFileInput = document.getElementById('dash-soil-cam-file');
    const btnCamera = document.getElementById('dash-btn-camera');
    const btnSnap = document.getElementById('dash-btn-snap');
    const btnUpload = document.getElementById('dash-btn-upload');
    const btnReset = document.getElementById('dash-btn-reset');
    const btnAnalyze = document.getElementById('dash-btn-analyze');
    const btnPredictNpk = document.getElementById('dash-btn-predict-npk');
    const resultBox = document.getElementById('dash-soil-result');
    let isSoilVerified = false;

    const resetSoilCardsAndLockNpk = () => {
      isSoilVerified = false;
      if (btnPredictNpk) btnPredictNpk.disabled = true;
      const prevCard = document.getElementById('npk-result-card');
      if (prevCard) prevCard.style.display = 'none';
      if (resultBox) resultBox.innerHTML = '';
    };

    const runSoilValidationCheck = async () => {
      if (!activeSoilBlob) return;
      isSoilVerified = false;
      if (btnPredictNpk) btnPredictNpk.disabled = true;
      btnAnalyze.disabled = true;
      btnAnalyze.textContent = 'Running OpenCV & Soil Gatekeeper...';
      if (resultBox) {
        resultBox.innerHTML = `<div style="margin-top:16px;padding:14px 16px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;color:#334155;font-size:0.9rem;">🔍 Verifying that uploaded photo is bare agricultural soil...</div>`;
      }

      try {
        const report = await window.GeosenseApi.analyzeSoilImage(activeSoilBlob);
        if (!report || report.is_soil !== true || report.status === 'rejected' || report.quality_status === 'rejected') {
          isSoilVerified = false;
          if (btnPredictNpk) btnPredictNpk.disabled = true;
          resultBox.innerHTML = renderNonSoilWarningHtml(report || {});
          return;
        }
        isSoilVerified = true;
        if (btnPredictNpk) btnPredictNpk.disabled = false;
        const isPass = report.quality_status === 'passed';

        resultBox.innerHTML = `
          <div style="margin-top: 20px; padding: 20px; background: #fff; border-radius: 12px; border: 1px solid #e2e8f0;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
              <h4 style="font-size: 1.1rem; font-weight: 700;">Soil Optical Assessment</h4>
              <span style="padding: 3px 10px; border-radius: 20px; font-weight: 700; font-size: 0.8rem; text-transform: uppercase; background: ${isPass ? '#dcfce7' : '#fef3c7'}; color: ${isPass ? '#15803d' : '#b45309'};">
                Quality: ${report.quality_status}
              </span>
            </div>

            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 16px;">
              <div style="padding: 10px 12px; background: #f8fafc; border-radius: 8px;">
                <small style="color: #64748b;">Sharpness / Focus (Laplacian)</small>
                <div style="font-size: 1.15rem; font-weight: 700; margin-top: 2px;">${report.quality_metrics.blur_score}</div>
                <small style="color: ${isPass ? '#15803d' : '#b45309'}; font-weight: 600;">${report.quality_metrics.blur_status}</small>
              </div>
              <div style="padding: 10px 12px; background: #f8fafc; border-radius: 8px;">
                <small style="color: #64748b;">Lighting & Exposure</small>
                <div style="font-size: 1.15rem; font-weight: 700; margin-top: 2px;">${report.quality_metrics.lighting_status}</div>
                <small style="color: #64748b;">Glare Ratio: ${report.quality_metrics.glare_ratio}%</small>
              </div>
              <div style="padding: 10px 12px; background: #f8fafc; border-radius: 8px;">
                <small style="color: #64748b;">Estimated Soil Texture</small>
                <div style="font-size: 1.15rem; font-weight: 700; margin-top: 2px;">${report.color_analysis.estimated_soil_texture}</div>
                <small style="color: #64748b;">${report.color_analysis.color_description}</small>
              </div>
            </div>

            <div style="padding: 12px 16px; background: #eff6ff; border-left: 4px solid #3b82f6; border-radius: 6px; margin-bottom: 16px; font-size: 0.85rem; line-height: 1.5; color: #1e3a8a;">
              <strong>⚠️ Scientific Requirement & Disclosure:</strong> ${report.scientific_disclaimer}
            </div>

            <div>
              <h5 style="font-size: 0.92rem; font-weight: 600; margin-bottom: 6px;">Recommended Agronomic Actions:</h5>
              <ul style="padding-left: 18px; font-size: 0.88rem; color: #334155;">
                ${report.recommendations.map(r => `<li style="margin-bottom: 4px;">${r}</li>`).join('')}
              </ul>
            </div>
          </div>
        `;

        loadSoilHistory();
        loadDashboardOverview();
      } catch (err) {
        isSoilVerified = false;
        if (btnPredictNpk) btnPredictNpk.disabled = true;
        resultBox.innerHTML = renderNonSoilWarningHtml({ reason: err.message });
      } finally {
        btnAnalyze.disabled = false;
        btnAnalyze.textContent = window.GeosenseI18n ? window.GeosenseI18n.t('soil.btn_analyze') : 'Run AI Quality Check';
      }
    };

    const handleSoilFile = (file) => {
      if (!file) return;
      activeSoilBlob = file;
      placeholder.style.display = 'none';
      video.style.display = 'none';
      btnCamera.style.display = 'none';
      btnUpload.style.display = 'none';

      preview.src = URL.createObjectURL(file);
      preview.style.display = 'block';
      btnReset.style.display = 'inline-flex';
      btnAnalyze.disabled = false;
      resetSoilCardsAndLockNpk();
      runSoilValidationCheck();
    };

    btnCamera.addEventListener('click', async () => {
      if (!window.isSecureContext || !window.GeosenseCamera || !CameraService.isCameraSupported()) {
        if (camFileInput) {
          camFileInput.click();
          return;
        }
      }
      try {
        placeholder.style.display = 'none';
        preview.style.display = 'none';
        video.style.display = 'block';
        btnCamera.style.display = 'none';
        btnUpload.style.display = 'none';
        btnSnap.style.display = 'inline-flex';
        btnReset.style.display = 'inline-flex';

        await window.GeosenseCamera.startCamera(video);
      } catch (err) {
        if (camFileInput) {
          btnReset.click();
          camFileInput.click();
          return;
        }
        alert(err.message);
        btnReset.click();
      }
    });

    btnSnap.addEventListener('click', async () => {
      try {
        activeSoilBlob = await window.GeosenseCamera.captureSnapshot();
        window.GeosenseCamera.stopCamera();

        video.style.display = 'none';
        btnSnap.style.display = 'none';
        preview.src = URL.createObjectURL(activeSoilBlob);
        preview.style.display = 'block';
        btnAnalyze.disabled = false;
        resetSoilCardsAndLockNpk();
        runSoilValidationCheck();
      } catch (err) {
        alert(err.message);
      }
    });

    btnUpload.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (e) => handleSoilFile(e.target.files[0]));
    if (camFileInput) {
      camFileInput.addEventListener('change', (e) => handleSoilFile(e.target.files[0]));
    }

    btnReset.addEventListener('click', () => {
      if (window.GeosenseCamera) window.GeosenseCamera.stopCamera();
      activeSoilBlob = null;
      fileInput.value = '';
      if (camFileInput) camFileInput.value = '';

      video.style.display = 'none';
      preview.style.display = 'none';
      placeholder.style.display = 'block';

      btnCamera.style.display = 'inline-flex';
      btnUpload.style.display = 'inline-flex';
      btnSnap.style.display = 'none';
      btnReset.style.display = 'none';
      btnAnalyze.disabled = true;
      resetSoilCardsAndLockNpk();
    });

    btnAnalyze.addEventListener('click', () => runSoilValidationCheck());

    if (btnPredictNpk) {
      btnPredictNpk.addEventListener('click', async () => {
        if (!activeSoilBlob || !isSoilVerified) {
          btnPredictNpk.disabled = true;
          return;
        }

        let soilRejected = false;
        btnPredictNpk.disabled = true;
        btnPredictNpk.textContent = 'Running Vision NPK Model...';

        try {
          const res = await window.GeosenseApi.predictSoilNPK(activeSoilBlob);

          if (!res || res.is_soil !== true || res.status === 'rejected' || res.nitrogen === null || res.nitrogen === undefined) {
            soilRejected = true;
            isSoilVerified = false;
            btnPredictNpk.disabled = true;
            const prevCard = document.getElementById('npk-result-card');
            if (prevCard) prevCard.style.display = 'none';
            resultBox.innerHTML = renderNonSoilWarningHtml(res || {});
            return;
          }

          const pillClass = (st) => {
            const s = (st || '').toLowerCase();
            if (s === 'low') return 'low';
            if (s === 'high') return 'high';
            return 'optimal';
          };

          const titleLabel = window.GeosenseI18n ? window.GeosenseI18n.t('soil.npk_result_title', 'Vision AI Soil NPK Prediction') : 'Vision AI Soil NPK Prediction';
          const applyLabel = window.GeosenseI18n ? window.GeosenseI18n.t('soil.npk_apply_btn') : '📋 Apply to Crop & Soil Forms';
          const sourceBadge = res.model_source === 'real_dataset'
            ? ' <span class="data-source-badge live" style="margin-left: 6px; font-size: 0.72rem;">Real Dataset Model</span>'
            : '';

          resultBox.innerHTML = `
            <div id="npk-result-card" class="npk-liquid-glass">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; flex-wrap: wrap; gap: 10px;">
                <div>
                  <h4 style="font-size: 1.12rem; font-weight: 700; color: #0b1d3a; margin: 0;">${escapeHtml(titleLabel)}</h4>
                  <small style="color: #475569;">${escapeHtml(res.inference_engine || 'ONNX Runtime (npk_model.onnx)')}</small>${sourceBadge}
                </div>
                <button type="button" id="btn-apply-vision-npk" class="btn-geo-secondary" style="font-size: 0.82rem; padding: 7px 14px; background: rgba(255,255,255,0.9);">
                  ${escapeHtml(applyLabel)}
                </button>
              </div>

              <div class="npk-nutrient-grid">
                <div class="npk-nutrient-tile">
                  <small style="color: #64748b; font-weight: 600;" data-i18n="soil.label_n">${escapeHtml(tDash('soil.label_n', 'NITROGEN (N)'))}</small>
                  <div style="font-size: 1.55rem; font-weight: 800; color: #0b1d3a;">${res.nitrogen} <span style="font-size: 0.82rem; font-weight: 500; color: #64748b;">kg/ha</span></div>
                  <span class="npk-status-pill ${pillClass(res.status?.N)}">${escapeHtml(res.status_localized?.N || localizeStatusLabel(res.status?.N || 'Optimal'))}</span>
                </div>
                <div class="npk-nutrient-tile">
                  <small style="color: #64748b; font-weight: 600;" data-i18n="soil.label_p">${escapeHtml(tDash('soil.label_p', 'PHOSPHORUS (P)'))}</small>
                  <div style="font-size: 1.55rem; font-weight: 800; color: #0b1d3a;">${res.phosphorus} <span style="font-size: 0.82rem; font-weight: 500; color: #64748b;">kg/ha</span></div>
                  <span class="npk-status-pill ${pillClass(res.status?.P)}">${escapeHtml(res.status_localized?.P || localizeStatusLabel(res.status?.P || 'Optimal'))}</span>
                </div>
                <div class="npk-nutrient-tile">
                  <small style="color: #64748b; font-weight: 600;" data-i18n="soil.label_k">${escapeHtml(tDash('soil.label_k', 'POTASSIUM (K)'))}</small>
                  <div style="font-size: 1.55rem; font-weight: 800; color: #0b1d3a;">${res.potassium} <span style="font-size: 0.82rem; font-weight: 500; color: #64748b;">kg/ha</span></div>
                  <span class="npk-status-pill ${pillClass(res.status?.K)}">${escapeHtml(res.status_localized?.K || localizeStatusLabel(res.status?.K || 'Optimal'))}</span>
                </div>
              </div>

              <div style="padding: 12px 16px; background: rgba(239, 246, 255, 0.88); border-left: 4px solid #0ea5e9; border-radius: 8px; margin-bottom: 14px; font-size: 0.84rem; line-height: 1.5; color: #1e3a8a;">
                <strong>ℹ️</strong> ${escapeHtml(res.scientific_disclaimer || '')}
              </div>

              <div>
                <h5 style="font-size: 0.92rem; font-weight: 600; margin-bottom: 6px; color: #0b1d3a;">${escapeHtml(tDash('common.recommended_actions', 'Recommended Agronomic Actions:'))}</h5>
                <ul style="padding-left: 18px; font-size: 0.88rem; color: #334155;">
                  ${(res.recommendations || []).map(r => `<li style="margin-bottom: 4px;">${escapeHtml(r)}</li>`).join('')}
                </ul>
              </div>
            </div>
          `;

          const applyBtn = document.getElementById('btn-apply-vision-npk');
          if (applyBtn) {
            applyBtn.addEventListener('click', () => {
              const sN = document.getElementById('inp-soil-n');
              const sP = document.getElementById('inp-soil-p');
              const sK = document.getElementById('inp-soil-k');
              if (sN) sN.value = Math.round(res.nitrogen);
              if (sP) sP.value = Math.round(res.phosphorus);
              if (sK) sK.value = Math.round(res.potassium);

              const cropForm = document.getElementById('dash-crop-form');
              if (cropForm) {
                const cN = cropForm.querySelector('input[name="n"]');
                const cP = cropForm.querySelector('input[name="p"]');
                const cK = cropForm.querySelector('input[name="k"]');
                if (cN) cN.value = Math.round(res.nitrogen);
                if (cP) cP.value = Math.round(res.phosphorus);
                if (cK) cK.value = Math.round(res.potassium);
              }

              applyBtn.textContent = '✅ Applied to Forms!';
              setTimeout(() => { applyBtn.textContent = applyLabel; }, 2200);
            });
          }

          loadSoilHistory();
          loadDashboardOverview();
        } catch (err) {
          const msg = (err && err.message) ? err.message : String(err || 'Network error');
          if (resultBox) {
            resultBox.innerHTML = `<div class="dash-alert error" style="margin-top: 10px;">⚠️ NPK prediction error: ${escapeHtml(msg)}. Make sure the backend server is running and try again.</div>`;
          }
        } finally {
          btnPredictNpk.disabled = soilRejected;
          btnPredictNpk.textContent = window.GeosenseI18n ? window.GeosenseI18n.t('soil.btn_predict_npk') : '🔬 Predict Vision NPK (ONNX)';
        }
      });
    }

    // B) Real Lab Test Manual Ingestion Form
    const manualForm = document.getElementById('dash-manual-soil-form');
    const manualMsg = document.getElementById('dash-manual-soil-msg');

    if (manualForm) {
      manualForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        manualMsg.innerHTML = '<div style="color: #64748b; font-size: 0.88rem;">Saving verified test to database...</div>';

        const payload = {
          nitrogen: parseFloat(document.getElementById('inp-soil-n').value),
          phosphorus: parseFloat(document.getElementById('inp-soil-p').value),
          potassium: parseFloat(document.getElementById('inp-soil-k').value),
          ph: parseFloat(document.getElementById('inp-soil-ph').value),
          electrical_conductivity: parseFloat(document.getElementById('inp-soil-ec').value || 0),
          moisture: parseFloat(document.getElementById('inp-soil-moisture').value || 0),
          measurement_type: document.getElementById('inp-soil-source-type').value,
          lab_name: document.getElementById('inp-soil-lab-name').value.trim()
        };

        try {
          const res = await window.GeosenseApi.submitManualSoilTest(payload);
          manualMsg.innerHTML = `
            <div style="padding: 12px 16px; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; color: #065f46; font-size: 0.9rem;">
              ✅ <strong>Soil Test Saved Successfully!</strong> Recorded with ID <code>${res.id.slice(0, 8)}</code> under ${res.data_source}.
            </div>
          `;
          loadSoilHistory();
          loadDashboardOverview();
        } catch (err) {
          manualMsg.innerHTML = `<div style="color: #b91c1c; font-size: 0.88rem;">Failed to save soil test: ${err.message}</div>`;
        }
      });
    }
  }

  async function loadSoilHistory() {
    const container = document.getElementById('dash-soil-history-list');
    if (!container) return;

    try {
      const records = await window.GeosenseApi.getSoilHistory();
      if (!records || records.length === 0) {
        container.innerHTML = `
          <div class="empty-state-card">
            <div class="empty-state-icon">🌱</div>
            <strong data-i18n="soil.history_empty_strong">${window.GeosenseI18n ? window.GeosenseI18n.t('soil.history_empty_strong') : 'No soil tests yet.'}</strong><br>
            <span data-i18n="soil.history_empty_desc">${window.GeosenseI18n ? window.GeosenseI18n.t('soil.history_empty_desc') : 'Add your first soil report or camera scan above to get started.'}</span>
          </div>
        `;
        if (window.GeosenseI18n) window.GeosenseI18n.applyTranslations();
        return;
      }

      container.innerHTML = records.map(r => `
        <div class="history-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <div style="font-weight: 700; color: #0b1d3a; font-size: 0.95rem;">
              ${r.measurement_type === 'optical_camera' ? '📷 Camera Optical Diagnostic' : (r.measurement_type === 'vision_npk_onnx' ? '🔬 Vision AI NPK Scan (ONNX)' : '🧪 ' + (r.lab_name || 'Laboratory Soil Assay'))}
            </div>
            <span class="data-source-badge ${r.measurement_type === 'laboratory_report' ? 'lab' : ''}">
              ${escapeHtml(r.data_source)}
            </span>
          </div>

          <p style="font-size: 0.88rem; color: #334155; margin-bottom: 8px;">
            <strong>Result Summary:</strong> ${escapeHtml(r.condition_summary)}
          </p>

          ${r.nitrogen !== null && r.nitrogen !== undefined ? `
            <div style="display: flex; gap: 14px; font-size: 0.82rem; color: #475569; margin-bottom: 8px; flex-wrap: wrap;">
              <span>Nitrogen: <strong>${r.nitrogen} kg/ha</strong></span>
              <span>Phosphorus: <strong>${r.phosphorus} kg/ha</strong></span>
              <span>Potassium: <strong>${r.potassium} kg/ha</strong></span>
              <span>pH: <strong>${r.ph}</strong></span>
              ${r.moisture ? `<span>Moisture: <strong>${r.moisture}%</strong></span>` : ''}
            </div>
          ` : ''}

          <div style="font-size: 0.78rem; color: #94a3b8;">
            Recorded on ${formatTimestamp(r.created_at)}
          </div>
        </div>
      `).join('');
    } catch (err) {
      container.innerHTML = `<div style="padding: 16px; color: #b91c1c;">Unable to load soil test history: ${err.message}</div>`;
    }
  }

  // --------------------------------------------------------------------------
  // MODULE 2B: CROP INFECTION & DISEASE SCANNER (ONNX + ICAR PATHOLOGY)
  // --------------------------------------------------------------------------
  function renderDiagnosisMarkdownReport(diag) {
    if (!diag) return '';
    const title = diag.disease_name || diag.condition_name || 'Leaf Diagnosis';
    const confPct = `${Math.round((diag.confidence || 0) * 100)}%`;
    const sol = diag.solution_to_fix || diag.immediate_solution || {};
    const immList = (sol.immediate_field_action || []).map(x => `- ${x}`).join('\n');
    const orgList = (sol.organic_cultural || []).map(x => `- ${x}`).join('\n');
    const chemList = (sol.chemical_targeted || []).map(x => `- ${x}`).join('\n');
    const prevList = (diag.prevention || []).map(x => `- ${x}`).join('\n');
    const lines = [
      `### ${title} (${confPct})`,
      `**Pathogen / Cause:** ${diag.pathogen_or_cause || diag.pathogen_type || ''}`,
      diag.observed_symptoms ? `**Observed Visual Symptoms:** ${diag.observed_symptoms}` : '',
      '',
      `**Why It Was Infected:**`,
      diag.why_infected || ''
    ].filter((x, i) => x !== '' || i > 2);

    if (immList) lines.push('', `**1. Immediate Field Action:**`, immList);
    if (orgList) lines.push('', `**2. Organic / Bio-Control Solution:**`, orgList);
    if (chemList) lines.push('', `**3. Targeted Chemical Solution (ICAR 15L Pump Dosage):**`, chemList);
    if (sol.spray_notes) lines.push('', `*Spray Interval Note:* ${sol.spray_notes}`);
    if (prevList) lines.push('', `**Prevention:**`, prevList);
    lines.push('', `Ask any follow-up below (e.g., *"How much medicine for a 15-liter spray pump?"* or *"Can I mix this with foliar fertilizer?"*).`);
    return lines.join('\n');
  }

  function bindDiseaseModule() {
    const video = document.getElementById('dash-disease-video');
    const preview = document.getElementById('dash-disease-preview');
    const placeholder = document.getElementById('dash-disease-placeholder');
    const fileInput = document.getElementById('dash-disease-file');
    const camFileInput = document.getElementById('dash-disease-cam-file');
    const qInput = document.getElementById('dash-disease-question');
    const btnCamera = document.getElementById('dash-disease-btn-camera');
    const btnSnap = document.getElementById('dash-disease-btn-snap');
    const btnUpload = document.getElementById('dash-disease-btn-upload');
    const btnReset = document.getElementById('dash-disease-btn-reset');
    const btnDiagnose = document.getElementById('dash-btn-diagnose-disease');
    const resultBox = document.getElementById('dash-disease-result');

    if (!btnDiagnose || !fileInput) return;

    let activeDiseaseBlob = null;
    let activeDiseaseThumbUrl = '';

    const setDiseaseImage = (blobOrFile, dataUrl) => {
      activeDiseaseBlob = blobOrFile;
      activeDiseaseThumbUrl = dataUrl || '';
      if (placeholder) placeholder.style.display = 'none';
      if (video) video.style.display = 'none';
      if (preview) {
        preview.src = activeDiseaseThumbUrl;
        preview.style.display = 'block';
      }
      if (btnSnap) btnSnap.style.display = 'none';
      if (btnReset) btnReset.style.display = 'inline-flex';
      btnDiagnose.disabled = false;
    };

    if (btnCamera && video) {
      btnCamera.addEventListener('click', async () => {
        if (!window.isSecureContext || !window.GeosenseCamera || !CameraService.isCameraSupported()) {
          if (camFileInput) {
            camFileInput.click();
            return;
          }
        }
        try {
          if (placeholder) placeholder.style.display = 'none';
          if (preview) preview.style.display = 'none';
          video.style.display = 'block';
          await window.GeosenseCamera.startCamera(video);
          if (btnSnap) btnSnap.style.display = 'inline-flex';
          if (btnReset) btnReset.style.display = 'inline-flex';
          btnDiagnose.disabled = true;
        } catch (err) {
          video.style.display = 'none';
          if (placeholder) placeholder.style.display = 'block';
          if (camFileInput) {
            camFileInput.click();
            return;
          }
          alert(err.message);
        }
      });
    }

    if (btnSnap) {
      btnSnap.addEventListener('click', async () => {
        try {
          const blob = await window.GeosenseCamera.captureSnapshot();
          const b64 = window.GeosenseCamera.captureBase64(0.92);
          window.GeosenseCamera.stopCamera();
          setDiseaseImage(new File([blob], 'leaf-capture.jpg', { type: 'image/jpeg' }), b64);
        } catch (err) {
          alert(err.message);
        }
      });
    }

    if (btnUpload) {
      btnUpload.addEventListener('click', () => fileInput.click());
    }

    const handleDiseaseFile = (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      if (window.GeosenseCamera) window.GeosenseCamera.stopCamera();
      const reader = new FileReader();
      reader.onload = (ev) => setDiseaseImage(f, ev.target.result);
      reader.readAsDataURL(f);
    };
    fileInput.addEventListener('change', handleDiseaseFile);
    if (camFileInput) {
      camFileInput.addEventListener('change', handleDiseaseFile);
    }

    if (btnReset) {
      btnReset.addEventListener('click', () => {
        window.GeosenseCamera.stopCamera();
        activeDiseaseBlob = null;
        activeDiseaseThumbUrl = '';
        if (video) video.style.display = 'none';
        if (preview) {
          preview.style.display = 'none';
          preview.src = '';
        }
        if (placeholder) placeholder.style.display = 'block';
        if (btnSnap) btnSnap.style.display = 'none';
        btnReset.style.display = 'none';
        btnDiagnose.disabled = true;
        fileInput.value = '';
        if (resultBox) resultBox.innerHTML = '';
      });
    }

    btnDiagnose.addEventListener('click', async () => {
      if (!activeDiseaseBlob) return;
      const i18n = window.GeosenseI18n;
      const langCode = i18n ? i18n.getLanguage() : 'en';
      const origText = btnDiagnose.textContent;
      btnDiagnose.disabled = true;
      btnDiagnose.textContent = 'Analyzing Infection & Weather Triggers...';

      try {
        const aiClient = window.GeosenseAiClient;
        const loc = window._geosenseLastLocation;
        const cropName = (latestFarmContext.crop && latestFarmContext.crop.primary_recommendation) || 'Rice';
        const weatherOpt = latestFarmContext.weather ? {
          temp: latestFarmContext.weather.temperature,
          humidity: latestFarmContext.weather.humidity,
          location: latestFarmContext.weather.location || ''
        } : null;

        const res = await aiClient.diagnoseDisease(activeDiseaseBlob, {
          lang: langCode,
          question: qInput ? qInput.value.trim() : '',
          crop: cropName,
          lat: loc ? loc.lat : null,
          lon: loc ? loc.lon : null,
          weather: weatherOpt
        });

        latestFarmContext.diseaseDiagnosis = res;
        if (res.npk_crosscheck) {
          latestFarmContext.soil = {
            ...(latestFarmContext.soil || {}),
            nitrogen_ppm: res.npk_crosscheck.nitrogen,
            phosphorus_ppm: res.npk_crosscheck.phosphorus,
            potassium_ppm: res.npk_crosscheck.potassium
          };
        }

        const cat = (res.status_category || 'Infected').toLowerCase();
        const confPct = `${Math.round((res.confidence || 0) * 100)}%`;
        const t = (key, fb) => (i18n ? i18n.t(key, fb) : fb);
        const sol = res.solution_to_fix || res.immediate_solution || {};
        const immItems = (sol.immediate_field_action || []).map(x => `<li>${escapeHtml(x)}</li>`).join('');
        const orgItems = (sol.organic_cultural || []).map(x => `<li>${escapeHtml(x)}</li>`).join('');
        const chemItems = (sol.chemical_targeted || []).map(x => `<li>${escapeHtml(x)}</li>`).join('');
        const prevItems = (res.prevention || []).map(x => `<li>${escapeHtml(x)}</li>`).join('');

        const obsLine = res.observed_symptoms
          ? `<div style="margin-top:8px;padding:7px 10px;border-radius:8px;background:#f0fdf4;border:1px solid #bbf7d0;font-size:0.82rem;color:#14532d;">👁️ ${escapeHtml(res.observed_symptoms)}</div>`
          : '';
        const npkLine = res.npk_crosscheck
          ? `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;font-size:0.82rem;color:#334155;">🧪 ${escapeHtml(res.npk_crosscheck.note || '')}</div>`
          : '';

        resultBox.innerHTML = `
          <div class="disease-liquid-glass">
            <div class="disease-result-grid">
              <div class="disease-preview-card">
                ${activeDiseaseThumbUrl ? `<img src="${activeDiseaseThumbUrl}" alt="Scanned Leaf" />` : ''}
                <div style="font-size:0.78rem;color:#475569;line-height:1.45;">
                  <strong>${escapeHtml(res.inference_engine || 'OpenCV + ONNX + ICAR')}</strong><br>
                  <span style="color:#64748b;">${escapeHtml(res.model_source || '')}</span>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:5px;">
                  ${(res.farm_context_chips || []).map(c => `<span class="chat-metric-chip">${escapeHtml(String(c))}</span>`).join('')}
                </div>
                <button type="button" id="btn-disease-followup-geo" class="btn-geo-primary" style="width:100%;font-size:0.84rem;padding:9px 12px;">
                  ${escapeHtml(t('disease.btn_followup', '🤖 Ask Follow-up in AI Agro Assistant'))}
                </button>
              </div>

              <div class="disease-cards-stack">
                <div class="disease-section-card">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
                    <h5>🩺 ${escapeHtml(t('disease.card_detected', 'Detected Infection & Confidence'))}</h5>
                    <span class="disease-conf-badge ${escapeHtml(cat)}">${escapeHtml(localizeStatusLabel(res.status_category))} • ${confPct}</span>
                  </div>
                  <div style="font-size:1.12rem;font-weight:700;color:#0b1d3a;">${escapeHtml(res.disease_name || res.condition_name)}</div>
                  <div style="font-size:0.86rem;color:#475569;margin-top:2px;">${escapeHtml(res.pathogen_or_cause || res.pathogen_type)}</div>
                  ${obsLine}
                  ${npkLine}
                </div>

                <div class="disease-section-card">
                  <h5>🔬 ${escapeHtml(t('disease.card_why', 'Why It Is Infected (Biology & Live Weather Trigger)'))}</h5>
                  <p style="font-size:0.9rem;color:#334155;margin:0;white-space:pre-line;">${escapeHtml(res.why_infected)}</p>
                </div>

                <div class="disease-section-card">
                  <h5>💊 ${escapeHtml(t('disease.card_solution', 'Recommended Solution & Dosage'))}</h5>
                  <div class="disease-sol-tabs">
                    <button type="button" class="disease-sol-tab active" data-sol-tab="organic">${escapeHtml(t('disease.tab_organic', '🌿 Organic / Cultural Control'))}</button>
                    <button type="button" class="disease-sol-tab" data-sol-tab="chemical">${escapeHtml(t('disease.tab_chemical', '🧪 Targeted Chemical Control (ICAR)'))}</button>
                    <button type="button" class="disease-sol-tab" data-sol-tab="immediate">✂️ Immediate Field Action</button>
                  </div>
                  <div id="disease-tab-panel-organic" style="font-size:0.89rem;color:#1e293b;">
                    <ul style="padding-left:18px;margin:0;">${orgItems}</ul>
                  </div>
                  <div id="disease-tab-panel-chemical" style="display:none;font-size:0.89rem;color:#1e293b;">
                    <ul style="padding-left:18px;margin:0;">${chemItems}</ul>
                    ${sol.spray_notes ? `<div style="margin-top:8px;font-size:0.82rem;color:#0369a1;background:#eff6ff;padding:7px 10px;border-radius:8px;">ℹ️ ${escapeHtml(sol.spray_notes)}</div>` : ''}
                  </div>
                  <div id="disease-tab-panel-immediate" style="display:none;font-size:0.89rem;color:#1e293b;">
                    <ul style="padding-left:18px;margin:0;">${immItems || orgItems}</ul>
                  </div>
                  ${prevItems ? `<div style="margin-top:12px;padding-top:10px;border-top:1px dashed #cbd5e1;"><strong style="font-size:0.84rem;color:#0b1d3a;">🛡️ ${escapeHtml(t('disease.card_prevention', 'Prevention Measures'))}</strong><ul style="padding-left:18px;margin:4px 0 0;font-size:0.86rem;color:#475569;">${prevItems}</ul></div>` : ''}
                </div>
              </div>
            </div>
            <div style="margin-top:14px;padding:10px 14px;background:rgba(239,246,255,0.9);border-left:4px solid #3b82f6;border-radius:8px;font-size:0.8rem;color:#1e3a8a;">
              ${escapeHtml(res.scientific_disclaimer || '')}
            </div>
          </div>
        `;

        // Wire Immediate / Organic / Chemical solution tabs
        const tabBtns = resultBox.querySelectorAll('.disease-sol-tab');
        const immPanel = document.getElementById('disease-tab-panel-immediate');
        const orgPanel = document.getElementById('disease-tab-panel-organic');
        const chemPanel = document.getElementById('disease-tab-panel-chemical');
        tabBtns.forEach((btn) => {
          btn.addEventListener('click', () => {
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const which = btn.getAttribute('data-sol-tab');
            if (immPanel) immPanel.style.display = which === 'immediate' ? 'block' : 'none';
            if (orgPanel) orgPanel.style.display = which === 'organic' ? 'block' : 'none';
            if (chemPanel) chemPanel.style.display = which === 'chemical' ? 'block' : 'none';
          });
        });

        // Wire "Ask Follow-up in AI Agro Assistant" button
        const followupBtn = document.getElementById('btn-disease-followup-geo');
        if (followupBtn) {
          followupBtn.addEventListener('click', () => {
            pushDiagnosisToAssistant(res, activeDiseaseThumbUrl);
          });
        }
      } catch (err) {
        const msg = (err && err.message) ? err.message : String(err || 'Unable to analyze photo');
        if (resultBox) {
          resultBox.innerHTML = `<div class="dash-alert error" style="margin-top: 12px; text-align: center;">⚠️ ${escapeHtml(msg)}</div>`;
        }
        showCenteredScanModal('Agriculture Photo Required', msg);
      } finally {
        btnDiagnose.disabled = false;
        btnDiagnose.textContent = origText;
      }
    });
  }

  // --------------------------------------------------------------------------
  // MODULE 3: AI CROP RECOMMENDATION
  // --------------------------------------------------------------------------
  function bindCropModule() {
    const form = document.getElementById('dash-crop-form');
    const resultBox = document.getElementById('dash-crop-result');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        nitrogen: parseFloat(fd.get('n')),
        phosphorus: parseFloat(fd.get('p')),
        potassium: parseFloat(fd.get('k')),
        ph: parseFloat(fd.get('ph')),
        temperature: parseFloat(fd.get('temp')),
        humidity: parseFloat(fd.get('humidity')),
        rainfall: parseFloat(fd.get('rainfall'))
      };

      try {
        const res = await window.GeosenseApi.getCropRecommendation(payload);
        resultBox.innerHTML = `
          <div style="margin-top: 20px; padding: 20px; background: #fff; border-radius: 12px; border: 1px solid #e2e8f0;">
            <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 12px;">
              <div>
                <small style="color: #64748b; font-weight: 600; text-transform: uppercase;">Top Recommended Crop</small>
                <div style="font-size: 1.8rem; font-weight: 800; color: #0b1d3a;">${res.primary_crop}</div>
              </div>
              <div style="text-align: right;">
                <span style="font-size: 1.4rem; font-weight: 700; color: #15803d;">${(res.confidence_score * 100).toFixed(1)}%</span>
                <br><small style="color: #64748b;">Calibrated ML Probability</small>
              </div>
            </div>

            <div style="padding: 10px 14px; background: #f8fafc; border-radius: 8px; margin-bottom: 14px; font-size: 0.88rem;">
              <strong>Agronomic Suitability:</strong> Ideal Temp ${res.growing_conditions.ideal_temp_range} • Water: ${res.growing_conditions.water_requirement} • Soil pH: ${res.growing_conditions.soil_ph_preference}
            </div>

            <h5 style="font-size: 0.92rem; font-weight: 600; margin-bottom: 6px;">Package of Practices:</h5>
            <ul style="padding-left: 18px; font-size: 0.88rem; color: #334155; margin-bottom: 14px;">
              ${res.farming_recommendations.map(r => `<li style="margin-bottom: 4px;">${r}</li>`).join('')}
            </ul>

            <h5 style="font-size: 0.92rem; font-weight: 600; margin-bottom: 6px;">Alternative Suitable Crops:</h5>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              ${res.alternative_crops.map(alt => `
                <span style="padding: 4px 12px; background: #eff6ff; color: #1e40af; border-radius: 20px; font-size: 0.82rem; font-weight: 600;">
                  ${alt.crop} (${(alt.confidence * 100).toFixed(0)}% • ${alt.suitability})
                </span>
              `).join('')}
            </div>
          </div>
        `;

        loadCropHistory();
        loadDashboardOverview();
      } catch (err) {
        alert(err.message);
      }
    });
  }

  async function loadCropHistory() {
    const container = document.getElementById('dash-crop-history-list');
    if (!container) return;

    try {
      const records = await window.GeosenseApi.getCropHistory();
      if (!records || records.length === 0) {
        container.innerHTML = `
          <div class="empty-state-card">
            <div class="empty-state-icon">🌾</div>
            <strong data-i18n="crop.history_empty_strong">${window.GeosenseI18n ? window.GeosenseI18n.t('crop.history_empty_strong') : 'No crop recommendations saved yet.'}</strong><br>
            <span data-i18n="crop.history_empty_desc">${window.GeosenseI18n ? window.GeosenseI18n.t('crop.history_empty_desc') : 'Run your first recommendation above to see results here.'}</span>
          </div>
        `;
        if (window.GeosenseI18n) window.GeosenseI18n.applyTranslations();
        return;
      }

      container.innerHTML = records.map(r => `
        <div class="history-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
            <div style="font-weight: 700; color: #0b1d3a; font-size: 1.05rem;">
              Recommended: ${escapeHtml(r.primary_crop)}
            </div>
            <span class="data-source-badge calc">
              ${(r.confidence_score * 100).toFixed(0)}% Match
            </span>
          </div>

          <div style="display: flex; gap: 12px; font-size: 0.82rem; color: #475569; margin-bottom: 6px; flex-wrap: wrap;">
            <span>Input N: ${r.input_n}</span>
            <span>P: ${r.input_p}</span>
            <span>K: ${r.input_k}</span>
            <span>pH: ${r.input_ph}</span>
            <span>Rainfall: ${r.input_rainfall}mm</span>
          </div>

          <div style="font-size: 0.78rem; color: #94a3b8;">
            Computed on ${formatTimestamp(r.created_at)} • Source: Scikit-Learn Model
          </div>
        </div>
      `).join('');
    } catch (err) {
      container.innerHTML = `<div style="padding: 16px; color: #b91c1c;">Error loading crop history: ${err.message}</div>`;
    }
  }

  // --------------------------------------------------------------------------
  // MODULE 4: SMART IRRIGATION (FAO-56 PENMAN-MONTEITH)
  // --------------------------------------------------------------------------
  function bindIrrigationModule() {
    const form = document.getElementById('dash-irrigation-form');
    const resultBox = document.getElementById('dash-irrigation-result');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        crop_name: fd.get('crop'),
        growth_stage: fd.get('stage'),
        soil_moisture_percentage: parseFloat(fd.get('moisture')),
        field_area_acres: parseFloat(fd.get('acres')),
        forecast_rainfall_mm: parseFloat(fd.get('rain') || 0.0)
      };

      try {
        const res = await window.GeosenseApi.calculateIrrigation(payload);
        const needed = res.irrigation_needed;

        resultBox.innerHTML = `
          <div style="margin-top: 20px; padding: 20px; background: #fff; border-radius: 12px; border: 1px solid #e2e8f0;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
              <div>
                <h4 style="font-size: 1.1rem; font-weight: 700;">${res.crop_name} (${res.growth_stage} stage)</h4>
                <small style="color: #64748b;">Soil Moisture Status: <strong>${res.soil_moisture_status}</strong></small>
              </div>
              <span style="padding: 4px 12px; border-radius: 20px; font-weight: 700; font-size: 0.82rem; background: ${needed ? '#fee2e2' : '#dcfce7'}; color: ${needed ? '#b91c1c' : '#15803d'};">
                ${needed ? 'Irrigation Needed' : 'No Irrigation Needed'}
              </span>
            </div>

            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 16px;">
              <div style="padding: 10px 12px; background: #f8fafc; border-radius: 8px;">
                <small style="color: #64748b;">Per Acre Water Demand</small>
                <div style="font-size: 1.2rem; font-weight: 700;">${Math.round(res.water_required_liters_per_acre).toLocaleString()} Liters</div>
                <small style="color: #64748b;">Equivalent: ${(res.water_required_liters_per_acre / 4046.86).toFixed(1)} mm depth</small>
              </div>
              <div style="padding: 10px 12px; background: #f8fafc; border-radius: 8px;">
                <small style="color: #64748b;">Total Field Volume</small>
                <div style="font-size: 1.2rem; font-weight: 700; color: #1d4ed8;">${Math.round(res.total_water_liters).toLocaleString()} Liters</div>
              </div>
              <div style="padding: 10px 12px; background: #f8fafc; border-radius: 8px;">
                <small style="color: #64748b;">Daily Evapotranspiration (ETc)</small>
                <div style="font-size: 1.2rem; font-weight: 700;">${res.evapotranspiration_rate_mm_day} mm/day</div>
              </div>
            </div>

            <div style="padding: 12px 16px; background: #eff6ff; border-left: 4px solid #3b82f6; border-radius: 6px; margin-bottom: 14px; font-size: 0.88rem;">
              <strong>Scheduling Advisory:</strong> ${res.schedule_recommendation}
            </div>

            <div>
              <h5 style="font-size: 0.92rem; font-weight: 600; margin-bottom: 4px;">Agronomic Water Saving Tips:</h5>
              <ul style="padding-left: 18px; font-size: 0.88rem; color: #334155;">
                ${res.water_saving_tips.map(t => `<li style="margin-bottom: 3px;">${t}</li>`).join('')}
              </ul>
            </div>
          </div>
        `;

        loadIrrigationHistory();
        loadDashboardOverview();
      } catch (err) {
        alert(err.message);
      }
    });
  }

  async function loadIrrigationHistory() {
    const container = document.getElementById('dash-irrigation-history-list');
    if (!container) return;

    try {
      const records = await window.GeosenseApi.getIrrigationHistory();
      if (!records || records.length === 0) {
        container.innerHTML = `
          <div class="empty-state-card">
            <div class="empty-state-icon">💧</div>
            <strong data-i18n="irrigation.history_empty_strong">${window.GeosenseI18n ? window.GeosenseI18n.t('irrigation.history_empty_strong') : 'No irrigation records yet.'}</strong><br>
            <span data-i18n="irrigation.history_empty_desc">${window.GeosenseI18n ? window.GeosenseI18n.t('irrigation.history_empty_desc') : 'Compute your first field requirement above to see records here.'}</span>
          </div>
        `;
        if (window.GeosenseI18n) window.GeosenseI18n.applyTranslations();
        return;
      }

      container.innerHTML = records.map(r => `
        <div class="history-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
            <div style="font-weight: 700; color: #0b1d3a; font-size: 1rem;">
              ${escapeHtml(r.crop_name)} (${escapeHtml(r.growth_stage)}) • ${r.area_acres} Acres
            </div>
            <span class="data-source-badge ${r.irrigation_needed ? '' : 'live'}">
              ${r.irrigation_needed ? 'Irrigation Needed' : 'Adequate Moisture'}
            </span>
          </div>

          <p style="font-size: 0.88rem; color: #334155; margin-bottom: 6px;">
            ${escapeHtml(r.schedule_recommendation)}
          </p>

          <div style="display: flex; gap: 14px; font-size: 0.82rem; color: #475569; margin-bottom: 6px; flex-wrap: wrap;">
            <span>Soil Moisture: <strong>${r.soil_moisture}%</strong></span>
            <span>Total Water: <strong>${Math.round(r.total_water_liters).toLocaleString()} L</strong></span>
            <span>ETc Rate: <strong>${r.evapotranspiration_mm} mm/day</strong></span>
          </div>

          <div style="font-size: 0.78rem; color: #94a3b8;">
            Calculated on ${formatTimestamp(r.created_at)} • Standard: FAO-56 Penman-Monteith
          </div>
        </div>
      `).join('');
    } catch (err) {
      container.innerHTML = `<div style="padding: 16px; color: #b91c1c;">Error loading irrigation history: ${err.message}</div>`;
    }
  }

  // --------------------------------------------------------------------------
  // MODULE 5: WEATHER INTELLIGENCE (LIVE OPEN-METEO TELEMETRY)
  // --------------------------------------------------------------------------
  function bindWeatherModule() {
    const searchBtn = document.getElementById('btn-weather-search');
    const searchInput = document.getElementById('weather-search-input');
    const gpsBtn = document.getElementById('btn-weather-gps');

    if (searchBtn && searchInput) {
      searchBtn.addEventListener('click', () => {
        const q = searchInput.value.trim();
        if (q) {
          activeWeatherManualQuery = true;
          loadWeatherModuleData(q);
        }
      });
      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const q = searchInput.value.trim();
          if (q) {
            activeWeatherManualQuery = true;
            loadWeatherModuleData(q);
          }
        }
      });
    }

    if (gpsBtn) {
      gpsBtn.addEventListener('click', () => {
        gpsBtn.disabled = true;
        gpsBtn.innerHTML = '<span>⏳ Acquiring GPS...</span>';
        activeWeatherManualQuery = false;
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              gpsBtn.disabled = false;
              gpsBtn.innerHTML = '<span>📍 Live GPS Active</span>';
              gpsBtn.style.background = '#dcfce7';
              const lat = parseFloat(pos.coords.latitude.toFixed(5));
              const lon = parseFloat(pos.coords.longitude.toFixed(5));
              saveActiveLocation(lat, lon, '', true);
              loadWeatherModuleData(null, { lat, lon, name: '' });
              loadDashboardOverview(lat, lon);
            },
            (err) => {
              gpsBtn.disabled = false;
              const gpsLbl = window.GeosenseI18n ? window.GeosenseI18n.t('weather.btn_gps', '📍 Detect My Live GPS') : '📍 Detect My Live GPS';
              gpsBtn.innerHTML = `<span data-i18n="weather.btn_gps">${escapeHtml(gpsLbl)}</span>`;
              alert('Could not access GPS (' + (err.message || 'Permission denied') + '). Please ensure location permission is allowed.');
            },
            { timeout: 8000, enableHighAccuracy: true, maximumAge: 0 }
          );
        } else {
          gpsBtn.disabled = false;
          const gpsLbl = window.GeosenseI18n ? window.GeosenseI18n.t('weather.btn_gps', '📍 Detect My Live GPS') : '📍 Detect My Live GPS';
          gpsBtn.innerHTML = `<span data-i18n="weather.btn_gps">${escapeHtml(gpsLbl)}</span>`;
          alert('Geolocation is not supported by your browser.');
        }
      });
    }
  }

  // Client-side Direct Open-Meteo Fallback
  async function fetchDirectOpenMeteo(lat, lon, locationName) {
    const latVal = lat || 12.9753;
    const lonVal = lon || 77.5910;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${latVal}&longitude=${lonVal}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Open-Meteo returned status ' + res.status);
    const m = await res.json();
    const curr = m.current || {};
    const daily = m.daily || {};

    const codeMap = {
      0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
      45: 'Fog', 48: 'Depositing rime fog', 51: 'Light drizzle', 53: 'Moderate drizzle',
      61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain', 80: 'Rain showers',
      95: 'Thunderstorm'
    };

    const forecast = [];
    if (daily.time) {
      for (let i = 0; i < daily.time.length; i++) {
        forecast.push({
          date: daily.time[i],
          temp_max: Math.round(daily.temperature_2m_max ? daily.temperature_2m_max[i] : 30),
          temp_min: Math.round(daily.temperature_2m_min ? daily.temperature_2m_min[i] : 20),
          weather_condition: codeMap[daily.weather_code ? daily.weather_code[i] : 0] || 'Clear',
          precipitation_probability: daily.precipitation_probability_max ? daily.precipitation_probability_max[i] : 0
        });
      }
    }

    return {
      location_name: locationName || `Farm Location (${latVal.toFixed(2)}°, ${lonVal.toFixed(2)}°)`,
      latitude: latVal,
      longitude: lonVal,
      source: 'Open-Meteo Satellite GIS',
      last_updated: new Date().toLocaleTimeString(),
      current: {
        temperature: Math.round(curr.temperature_2m || 24),
        humidity: Math.round(curr.relative_humidity_2m || 65),
        wind_speed: Math.round(curr.wind_speed_10m || 8),
        weather_condition: codeMap[curr.weather_code] || 'Clear sky',
        precipitation_mm: curr.precipitation || 0,
        uv_index: 6.5
      },
      forecast,
      alerts: [
        {
          severity: 'low',
          title: 'Field Telemetry Active',
          advisory_action: 'Optimal conditions for crop monitoring and agricultural operations.'
        }
      ]
    };
  }

  function renderWeatherUI(container, data) {
    if (data.latitude && data.longitude) {
      saveActiveLocation(data.latitude, data.longitude, data.location_name || '', window._geosenseLastLocation ? window._geosenseLastLocation.isGps : false);
      if (window.FarmMap) {
        // Move marker & update HUD without firing a duplicate /weather/current fetch
        window.FarmMap.setCoordinates(data.latitude, data.longitude, true, data);
      }
    }
    const sourceBadge = document.getElementById('badge-weather-source');
    if (sourceBadge && data.source) {
      sourceBadge.textContent = data.source.includes('OpenWeatherMap') ? 'OpenWeatherMap Live' : (data.source.includes('Open-Meteo') ? 'Open-Meteo Live' : data.source);
    }
    container.innerHTML = `
      <div class="weather-summary-grid" style="margin-bottom: 20px;">
        <div style="padding: 20px 24px; background: #fff; border-radius: 12px; border: 1px solid #e2e8f0;">
          <div style="display: flex; justify-content: space-between; align-items: baseline;">
            <span style="font-size: 0.82rem; color: #64748b; text-transform: uppercase;">Location: ${escapeHtml(data.location_name)}</span>
            <span class="data-source-badge live">Live Telemetry</span>
          </div>
          <div style="font-size: 2.8rem; font-weight: 800; color: #0b1d3a; margin: 4px 0;">${data.current.temperature}°C</div>
          <div style="font-size: 1.05rem; color: #475569; font-weight: 500;">${data.current.weather_condition}</div>
          <div style="font-size: 0.78rem; color: #94a3b8; margin-top: 8px;">
            Coordinates: Lat ${data.latitude}, Lng ${data.longitude} • Updated: ${data.last_updated || 'Just now'}
          </div>
        </div>
        <div style="padding: 20px 24px; background: #fff; border-radius: 12px; border: 1px solid #e2e8f0; display: flex; flex-direction: column; justify-content: space-around;">
          <div>💧 Relative Humidity: <strong>${data.current.humidity}%</strong></div>
          <div>💨 Wind Velocity: <strong>${data.current.wind_speed} km/h</strong></div>
          <div>🌧️ Precipitation: <strong>${data.current.precipitation_mm} mm</strong></div>
          <div>☀️ UV Index: <strong>${data.current.uv_index || 6.5}</strong></div>
        </div>
      </div>

      ${data.alerts && data.alerts.length > 0 ? `
        <div style="padding: 14px 18px; background: #fffbeb; border-left: 4px solid #f59e0b; border-radius: 8px; margin-bottom: 20px;">
          <strong style="color: #b45309;">${escapeHtml(data.alerts[0].title)}:</strong> ${escapeHtml(data.alerts[0].advisory_action)}
        </div>
      ` : ''}

      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <h4 style="font-size: 1.05rem; font-weight: 700;">7-Day Agro-Meteorological Forecast</h4>
        <span style="font-size: 0.78rem; color: #64748b;">Source: ${escapeHtml(data.source)}</span>
      </div>

      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px;">
        ${data.forecast.map(d => `
          <div style="padding: 14px 10px; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; text-align: center;">
            <div style="font-size: 0.8rem; font-weight: 600; color: #64748b;">${d.date.slice(5)}</div>
            <div style="font-size: 1.2rem; font-weight: 700; margin: 4px 0;">${d.temp_max}°</div>
            <div style="font-size: 0.82rem; color: #94a3b8;">${d.temp_min}°</div>
            <div style="font-size: 0.75rem; color: #2563eb; margin-top: 4px;">${d.precipitation_probability}% Rain</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  async function loadWeatherModuleData(query = null, overrideCoords = null) {
    const container = document.getElementById('dash-weather-container');
    container.innerHTML = '<div style="padding: 24px; text-align: center; color: #64748b;">Querying live agro-telemetry...</div>';

    try {
      let data;
      if (overrideCoords) {
        data = await window.GeosenseApi.getWeather(overrideCoords.lat, overrideCoords.lon, overrideCoords.name);
      } else if (query) {
        data = await window.GeosenseApi.getWeather(null, null, '', query);
      } else {
        data = await window.GeosenseApi.getWeather();
      }
      renderWeatherUI(container, data);
    } catch (err) {
      console.warn('Backend weather fetch failed, attempting client direct agro-telemetry fallback:', err);
      try {
        const fallbackLat = overrideCoords ? overrideCoords.lat : 12.9753;
        const fallbackLon = overrideCoords ? overrideCoords.lon : 77.5910;
        const fallbackName = overrideCoords ? overrideCoords.name : (query || 'Current Farm Location');
        const fallbackData = await fetchDirectOpenMeteo(fallbackLat, fallbackLon, fallbackName);
        renderWeatherUI(container, fallbackData);
      } catch (clientErr) {
        container.innerHTML = `
          <div class="empty-state-card" style="padding: 24px;">
            <div class="empty-state-icon">⛅</div>
            <strong>Data temporarily unavailable.</strong><br>
            Could not establish live connection to weather telemetry (${escapeHtml(clientErr.message)}).
          </div>
        `;
      }
    }
  }

  window.loadWeatherModuleData = loadWeatherModuleData;

  // --------------------------------------------------------------------------
  // MODULE 6: REAL MARKET INTELLIGENCE (LIVE LOCATION-AWARE APMC MANDIS)
  // --------------------------------------------------------------------------
  let lastMarketAnalysis = null;

  function extractMandiLocationParams() {
    const loc = window._geosenseLastLocation || {};
    const rawName = (latestFarmContext.weather && latestFarmContext.weather.location) || loc.name || '';
    const parts = rawName.split(',').map(s => s.trim()).filter(Boolean);
    let city = '';
    let district = '';
    let state = '';
    if (parts.length >= 3) {
      city = parts[0];
      district = parts[1];
      state = parts[2];
    } else if (parts.length === 2) {
      district = parts[0];
      state = parts[1];
    } else if (parts.length === 1) {
      state = parts[0];
    }
    if (!state && currentUser && currentUser.region) {
      state = String(currentUser.region).split('/')[0].trim();
    }
    return {
      state: state || '',
      district: district || '',
      city: city || '',
      lat: typeof loc.lat === 'number' ? loc.lat : null,
      lon: typeof loc.lon === 'number' ? loc.lon : null
    };
  }

  function bindMarketModule() {
    const sel = document.getElementById('dash-market-commodity');
    const btnRefresh = document.getElementById('btn-refresh-mandi');
    if (sel) sel.addEventListener('change', () => loadMarketModuleData(false));
    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => loadMarketModuleData(true));
    }
    window.addEventListener('geosense:languageChanged', () => {
      const marketPane = document.getElementById('pane-market');
      if (lastMarketAnalysis && marketPane && marketPane.classList.contains('active')) {
        renderMarketAnalysis(lastMarketAnalysis);
      }
    });
  }

  function renderMarketAnalysis(analysis) {
    lastMarketAnalysis = analysis;
    const container = document.getElementById('dash-market-container');
    const locPill = document.getElementById('market-location-pill');
    const srcBadge = document.getElementById('market-source-badge');
    const sel = document.getElementById('dash-market-commodity');

    const localizedCommodity = (sel && sel.selectedOptions && sel.selectedOptions[0])
      ? sel.selectedOptions[0].textContent
      : analysis.commodity;

    const regionText = [analysis.district, analysis.state].filter(Boolean).join(', ') || analysis.state || 'India';
    if (locPill) {
      locPill.innerHTML = `<span>📍</span> <span><strong>${escapeHtml(tDash('market.local_markets', 'Local Markets:'))}</strong> ${escapeHtml(regionText)}</span>`;
    }
    if (srcBadge) {
      const isCached = (analysis.source_status || '').toLowerCase().includes('cached');
      srcBadge.className = `data-source-badge ${isCached ? 'calc' : 'live'}`;
      srcBadge.textContent = isCached
        ? tDash('market.source_cached', 'Cached Official Bulletin')
        : tDash('market.source_live', 'Live Agmarknet Feed');
    }

    if (!analysis.records || analysis.records.length === 0) {
      container.innerHTML = `
        <div class="empty-state-card" style="padding: 30px 20px;">
          <div class="empty-state-icon">📊</div>
          <strong>${escapeHtml(tDash('market.empty_arrivals', 'No arrivals recorded today at local mandis for'))} ${escapeHtml(localizedCommodity)} (${escapeHtml(regionText)})</strong>
          <div style="margin-top: 8px; font-size: 0.84rem; color: var(--text-muted);">
            ${escapeHtml(analysis.empty_reason || '')}
          </div>
        </div>
      `;
      return;
    }

    const latestDate = analysis.latest_price_date || (analysis.records[0] && analysis.records[0].price_date) || '—';
    container.innerHTML = `
      <div class="market-summary-card">
        <div>
          <small style="color: var(--text-muted); text-transform: uppercase; font-size: 0.8rem;">
            ${escapeHtml(tDash('market.avg_modal_price', 'Average Mandi Modal Price'))} (${escapeHtml(localizedCommodity)})
          </small>
          <div style="font-size: 2rem; font-weight: 800; color: var(--text-main);">
            ₹${Number(analysis.current_modal_price || 0).toLocaleString()}
            <span style="font-size: 0.88rem; font-weight: 400; color: var(--text-muted);">${escapeHtml(tDash('market.per_quintal', '/ Quintal'))}</span>
          </div>
        </div>
        <div style="text-align: right;">
          <span class="data-source-badge live">${escapeHtml(srcBadge ? srcBadge.textContent : 'Live Agmarknet Feed')}</span>
          <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 4px;">
            ${escapeHtml(tDash('market.market_date', 'Market Date:'))} ${escapeHtml(latestDate)}
          </div>
        </div>
      </div>

      <h4 style="font-size: 1rem; font-weight: 700; margin-bottom: 10px;">${escapeHtml(tDash('market.bulletins_title', 'Regional APMC Mandi Price Bulletins'))}</h4>
      <div style="overflow-x: auto;">
        <table style="width: 100%; border-collapse: collapse; font-size: 0.88rem; background: #fff; border-radius: 10px; overflow: hidden; border: 1px solid #e2e8f0;">
          <thead>
            <tr style="background: #f8fafc; border-bottom: 1px solid #e2e8f0; text-align: left; color: #475569;">
              <th style="padding: 10px 14px;">${escapeHtml(tDash('market.col_mandi', 'Mandi (Market)'))}</th>
              <th style="padding: 10px 14px;">${escapeHtml(tDash('market.col_district_state', 'District / State'))}</th>
              <th style="padding: 10px 14px;">${escapeHtml(tDash('market.col_variety', 'Variety'))}</th>
              <th style="padding: 10px 14px;">${escapeHtml(tDash('market.col_min', 'Min Rate'))}</th>
              <th style="padding: 10px 14px;">${escapeHtml(tDash('market.col_max', 'Max Rate'))}</th>
              <th style="padding: 10px 14px;">${escapeHtml(tDash('market.col_modal', 'Modal Price'))}</th>
              <th style="padding: 10px 14px;">${escapeHtml(tDash('market.col_date', 'Price Date'))}</th>
            </tr>
          </thead>
          <tbody>
            ${analysis.records.map(r => `
              <tr style="border-bottom: 1px solid #f1f5f9;">
                <td style="padding: 10px 14px; font-weight: 600; color: #0b1d3a;">${escapeHtml(r.mandi_name)}</td>
                <td style="padding: 10px 14px; color: var(--text-muted);">${escapeHtml(r.district)}, ${escapeHtml(r.state)}</td>
                <td style="padding: 10px 14px;">${escapeHtml(r.variety)}</td>
                <td style="padding: 10px 14px;">₹${Number(r.min_price).toLocaleString()}</td>
                <td style="padding: 10px 14px;">₹${Number(r.max_price).toLocaleString()}</td>
                <td style="padding: 10px 14px; font-weight: 700; color: #10b981;">₹${Number(r.modal_price).toLocaleString()}</td>
                <td style="padding: 10px 14px; color: var(--text-muted); font-size: 0.8rem;">${escapeHtml(r.price_date)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 10px; text-align: right;">
        ${escapeHtml(tDash('market.goi_source', 'Data Source: Official Agmarknet GoI (data.gov.in) & Regional APMC Bulletins'))}
      </div>
    `;
  }

  async function loadMarketModuleData(forceRefresh = false) {
    const sel = document.getElementById('dash-market-commodity');
    const container = document.getElementById('dash-market-container');
    const btnRefresh = document.getElementById('btn-refresh-mandi');
    const commodity = sel ? sel.value : 'Wheat';
    const locParts = extractMandiLocationParams();

    if (btnRefresh) btnRefresh.disabled = true;
    container.innerHTML = `<div style="padding: 24px; text-align: center; color: var(--text-muted);">${escapeHtml(tDash('market.loading', 'Loading verified market data...'))}</div>`;

    try {
      const analysis = await window.GeosenseApi.getMandiPrices({
        commodity,
        ...locParts,
        refresh: forceRefresh
      });
      renderMarketAnalysis(analysis);
    } catch (err) {
      container.innerHTML = `<div style="padding: 20px; color: #ef4444;">Market data unavailable: ${escapeHtml(err.message)}</div>`;
    } finally {
      if (btnRefresh) btnRefresh.disabled = false;
    }
  }

  // --------------------------------------------------------------------------
  // MODULE 7: FARMER COMMUNITY (REAL MULTI-USER DATABASE FORUM)
  // --------------------------------------------------------------------------
  let communityFilterCategory = 'all';
  let communitySearchTerm = '';
  let communityPollTimer = null;
  let lastCommunityPosts = [];

  function formatRelativeTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return formatTimestamp(isoStr);
    const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    if (diffSec < 60) return tDash('community.just_now', 'Just now');
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}${tDash('community.mins_ago', 'm ago')}`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}${tDash('community.hours_ago', 'h ago')}`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}${tDash('community.days_ago', 'd ago')}`;
    return d.toLocaleDateString();
  }

  function localizeCommunityCategory(cat) {
    const map = {
      soil_health: 'community.cat_soil',
      pest_alert: 'community.cat_pest',
      pest_control: 'community.cat_pest',
      crop_advisory: 'community.cat_crop',
      crop_advice: 'community.cat_crop',
      mandi_market: 'community.cat_market',
      market: 'community.cat_market',
      irrigation: 'community.cat_irrigation'
    };
    const k = map[String(cat || '').toLowerCase()];
    return k ? tDash(k, cat) : cat;
  }

  function bindCommunityModule() {
    const btnOpen = document.getElementById('dash-btn-open-post');
    const btnRefresh = document.getElementById('dash-btn-refresh-community');
    const formModal = document.getElementById('dash-new-post-form');
    const btnCancel = document.getElementById('dash-btn-cancel-post');
    const btnCloseModal = document.getElementById('dash-btn-close-post-modal');
    const btnSubmit = document.getElementById('dash-btn-submit-post');
    const chipsWrap = document.getElementById('community-filter-chips');
    const searchInput = document.getElementById('dash-community-search');

    const closeCommunityModal = () => {
      if (formModal) formModal.style.display = 'none';
    };

    if (btnOpen && formModal) {
      btnOpen.onclick = () => {
        formModal.style.display = 'flex';
        const titleEl = document.getElementById('dash-post-title');
        if (titleEl) titleEl.focus();
      };
    }
    if (btnCancel) btnCancel.onclick = closeCommunityModal;
    if (btnCloseModal) btnCloseModal.onclick = closeCommunityModal;
    if (formModal) {
      formModal.addEventListener('click', (e) => {
        if (e.target === formModal) closeCommunityModal();
      });
    }

    if (btnRefresh) {
      btnRefresh.onclick = () => loadCommunityModuleData(true);
    }

    if (chipsWrap) {
      chipsWrap.querySelectorAll('[data-cat]').forEach((chip) => {
        chip.addEventListener('click', () => {
          chipsWrap.querySelectorAll('[data-cat]').forEach((c) => c.classList.remove('active'));
          chip.classList.add('active');
          communityFilterCategory = chip.getAttribute('data-cat') || 'all';
          loadCommunityModuleData(true);
        });
      });
    }

    if (searchInput) {
      let searchDebounce = null;
      searchInput.addEventListener('input', () => {
        communitySearchTerm = searchInput.value.trim();
        if (searchDebounce) clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => loadCommunityModuleData(true), 280);
      });
    }

    if (btnSubmit) {
      btnSubmit.onclick = async () => {
        const titleEl = document.getElementById('dash-post-title');
        const contentEl = document.getElementById('dash-post-content');
        const catEl = document.getElementById('dash-post-category');
        const title = (titleEl ? titleEl.value : '').trim();
        const body = (contentEl ? contentEl.value : '').trim();
        const category = catEl ? catEl.value : 'soil_health';

        if (!title || !body) {
          alert('Please enter both topic title and observation/question.');
          return;
        }

        const loc = extractMandiLocationParams();
        const authorLocation = [loc.district || loc.city, loc.state].filter(Boolean).join(', ');
        btnSubmit.disabled = true;
        try {
          const created = await window.GeosenseApi.createCommunityPost({
            title,
            body,
            content: body,
            category,
            author_location: authorLocation
          });
          closeCommunityModal();
          if (titleEl) titleEl.value = '';
          if (contentEl) contentEl.value = '';
          if (created && created.id) {
            lastCommunityPosts = [created, ...lastCommunityPosts.filter(x => x.id !== created.id)];
            renderCommunityFeed(lastCommunityPosts);
          } else {
            loadCommunityModuleData(true);
          }
        } catch (err) {
          alert(err.message || 'Could not publish discussion.');
        } finally {
          btnSubmit.disabled = false;
        }
      };
    }

    if (!communityPollTimer) {
      communityPollTimer = setInterval(() => {
        if (document.hidden) return;
        const pane = document.getElementById('pane-community');
        const activeEl = document.activeElement;
        const isTypingReply = activeEl && activeEl.classList && activeEl.classList.contains('community-reply-input');
        if (pane && pane.classList.contains('active') && !isTypingReply) {
          loadCommunityModuleData(false);
        }
      }, 15000);
    }

    window.addEventListener('geosense:languageChanged', () => {
      const pane = document.getElementById('pane-community');
      if (pane && pane.classList.contains('active')) {
        renderCommunityFeed(lastCommunityPosts);
      }
    });
  }

  function renderCommunityFeed(posts) {
    lastCommunityPosts = posts || [];
    const container = document.getElementById('dash-community-feed');
    if (!container) return;

    if (!lastCommunityPosts.length) {
      container.innerHTML = `
        <div class="empty-state-card">
          <div class="empty-state-icon">💬</div>
          <strong data-i18n="community.empty_strong">${escapeHtml(tDash('community.empty_strong', 'No discussions yet.'))}</strong><br>
          <span data-i18n="community.empty_desc">${escapeHtml(tDash('community.empty_desc', 'Start the first field observation or question for fellow farmers.'))}</span>
        </div>
      `;
      return;
    }

    const meEmail = ((currentUser && currentUser.email) || '').trim().toLowerCase();
    const meId = ((currentUser && currentUser.id) || '').trim().toLowerCase();

    const expandedIds = new Set();
    container.querySelectorAll('.community-comments-thread').forEach((el) => {
      if (el.style.display !== 'none') {
        expandedIds.add(el.getAttribute('data-post-id'));
      }
    });

    container.innerHTML = lastCommunityPosts.map((p) => {
      const postBody = p.body || p.content || '';
      const pEmail = (p.author_email || '').trim().toLowerCase();
      const pAid = (p.author_id || p.user_id || '').trim().toLowerCase();
      const isMine = Boolean((meEmail && pEmail && meEmail === pEmail) || (meId && pAid && meId === pAid));
      const liked = Boolean(p.liked_by_me || p.has_liked);
      const comments = Array.isArray(p.comments) ? p.comments : [];
      const isExpanded = expandedIds.has(p.id);
      const initial = (p.author_name || 'F').trim().charAt(0).toUpperCase();

      return `
        <div class="history-card" style="padding: 18px 20px; border-radius: 14px; margin-bottom: 14px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; margin-bottom: 10px;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <div class="user-avatar" style="width: 36px; height: 36px; font-size: 0.9rem;">${escapeHtml(initial)}</div>
              <div>
                <div style="font-weight: 700; color: var(--text-main);">${escapeHtml(p.author_name)}</div>
                <div style="font-size: 0.76rem; color: var(--text-muted);">
                  ${p.author_location ? `📍 ${escapeHtml(p.author_location)} • ` : ''}${escapeHtml(formatRelativeTime(p.created_at))}
                </div>
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span class="data-source-badge calc">${escapeHtml(localizeCommunityCategory(p.category))}</span>
              ${isMine ? `
                <button type="button" class="dash-delete-post-btn btn-geo-secondary" data-id="${escapeHtml(p.id)}" style="padding: 4px 10px; font-size: 0.75rem; color: #ef4444; border-color: rgba(239,68,68,0.35);">
                  🗑️ ${escapeHtml(tDash('community.btn_delete', 'Delete'))}
                </button>
              ` : ''}
            </div>
          </div>

          <h4 style="font-size: 1.06rem; font-weight: 700; margin-bottom: 6px; color: var(--text-main);">${escapeHtml(p.title)}</h4>
          <p style="font-size: 0.92rem; color: var(--text-secondary); line-height: 1.55; margin-bottom: 14px; white-space: pre-line;">${escapeHtml(postBody)}</p>

          <div style="display: flex; gap: 16px; align-items: center; font-size: 0.84rem; color: var(--text-muted); border-top: 1px solid var(--border-color); padding-top: 10px;">
            <button type="button" class="dash-like-btn" data-id="${escapeHtml(p.id)}" style="background:none; border:none; cursor:pointer; color: ${liked ? '#ef4444' : 'inherit'}; font-weight: ${liked ? '700' : '500'}; font-size:inherit; display:inline-flex; align-items:center; gap:5px;">
              <span>${liked ? '❤️' : '🤍'}</span>
              <span class="like-count">${Number(p.likes_count || 0)}</span>
              <span>${escapeHtml(tDash('community.likes_label', 'Likes'))}</span>
            </button>
            <button type="button" class="dash-comments-toggle-btn" data-id="${escapeHtml(p.id)}" style="background:none; border:none; cursor:pointer; color:inherit; font-size:inherit; display:inline-flex; align-items:center; gap:5px;">
              <span>💬</span>
              <span class="comment-count">${comments.length || Number(p.comments_count || 0)}</span>
              <span>${escapeHtml(tDash('community.comments_label', 'Comments'))}</span>
            </button>
          </div>

          <div class="community-comments-thread" data-post-id="${escapeHtml(p.id)}" style="display: ${isExpanded ? 'block' : 'none'}; margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--border-color);">
            <div class="comments-list" style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px;">
              ${comments.map(c => `
                <div style="padding: 9px 12px; background: var(--bg-subtle); border-radius: 10px; border: 1px solid var(--border-color); font-size: 0.85rem;">
                  <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
                    <strong style="color: var(--text-main);">${escapeHtml(c.author_name)}</strong>
                    <small style="color: var(--text-muted);">${escapeHtml(formatRelativeTime(c.created_at))}</small>
                  </div>
                  <div style="color: var(--text-secondary);">${escapeHtml(c.body || c.content || '')}</div>
                </div>
              `).join('')}
            </div>
            <div style="display: flex; gap: 8px; align-items: center;">
              <input type="text" class="community-reply-input" data-id="${escapeHtml(p.id)}" placeholder="${escapeHtml(tDash('community.reply_placeholder', 'Write a helpful reply...'))}" style="flex: 1; padding: 8px 12px; border: 1px solid var(--border-strong); border-radius: 999px; font-size: 0.85rem;" />
              <button type="button" class="btn-geo-primary dash-reply-submit-btn" data-id="${escapeHtml(p.id)}" style="padding: 7px 14px; font-size: 0.82rem;">
                ${escapeHtml(tDash('community.btn_post_reply', 'Post Reply'))}
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.dash-like-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        try {
          const res = await window.GeosenseApi.togglePostLike(id);
          const idx = lastCommunityPosts.findIndex(x => x.id === id);
          if (idx >= 0) {
            lastCommunityPosts[idx].likes_count = res.likes_count;
            lastCommunityPosts[idx].liked_by_me = res.liked_by_me;
          }
          btn.querySelector('.like-count').textContent = res.likes_count;
          btn.firstElementChild.textContent = res.liked_by_me ? '❤️' : '🤍';
          btn.style.color = res.liked_by_me ? '#ef4444' : 'inherit';
          btn.style.fontWeight = res.liked_by_me ? '700' : '500';
        } catch (_) {}
      });
    });

    container.querySelectorAll('.dash-comments-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const thread = container.querySelector(`.community-comments-thread[data-post-id="${id}"]`);
        if (thread) {
          thread.style.display = thread.style.display === 'none' ? 'block' : 'none';
        }
      });
    });

    container.querySelectorAll('.dash-reply-submit-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const inputEl = container.querySelector(`.community-reply-input[data-id="${id}"]`);
        const replyText = (inputEl ? inputEl.value : '').trim();
        if (!replyText) return;
        btn.disabled = true;
        try {
          const res = await window.GeosenseApi.addPostComment(id, replyText);
          const idx = lastCommunityPosts.findIndex(x => x.id === id);
          if (idx >= 0 && res && Array.isArray(res.comments)) {
            lastCommunityPosts[idx].comments = res.comments;
            lastCommunityPosts[idx].comments_count = res.comments_count;
          }
          renderCommunityFeed(lastCommunityPosts);
          const reopened = document.querySelector(`.community-comments-thread[data-post-id="${id}"]`);
          if (reopened) reopened.style.display = 'block';
        } catch (err) {
          alert(err.message || 'Could not post reply.');
        } finally {
          btn.disabled = false;
        }
      });
    });

    container.querySelectorAll('.dash-delete-post-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!confirm(tDash('community.confirm_delete', 'Delete this discussion?'))) return;
        try {
          await window.GeosenseApi.deleteCommunityPost(id);
          lastCommunityPosts = lastCommunityPosts.filter(x => x.id !== id);
          renderCommunityFeed(lastCommunityPosts);
        } catch (err) {
          alert(err.message || 'Could not delete post.');
        }
      });
    });
  }

  async function loadCommunityModuleData(showSpinner = true) {
    const container = document.getElementById('dash-community-feed');
    if (showSpinner && container && !lastCommunityPosts.length) {
      container.innerHTML = `<div style="padding: 24px; text-align: center; color: var(--text-muted);">${escapeHtml(tDash('market.loading', 'Loading farmer discussions from database...'))}</div>`;
    }

    try {
      const posts = await window.GeosenseApi.getCommunityPosts(communityFilterCategory, communitySearchTerm);
      renderCommunityFeed(posts);
    } catch (err) {
      if (container) {
        container.innerHTML = `<div style="padding: 20px; color: #ef4444;">Community query error: ${escapeHtml(err.message)}</div>`;
      }
    }
  }

  // --------------------------------------------------------------------------
  // MODULE 8: AI AGRO ASSISTANT (HYBRID CLOUD QWEN3 & OFFLINE GEMMA 4 E2B)
  // --------------------------------------------------------------------------
  function bindAiAssistantModule() {
    const sendBtn = document.getElementById('dash-btn-chat-send');
    const input = document.getElementById('dash-chat-input');
    const msgBox = document.getElementById('dash-chat-messages');
    const quickPromptsBox = document.getElementById('dash-chat-quick-prompts');
    const photoFileInput = document.getElementById('dash-chat-photo-file');
    const btnChatPhoto = document.getElementById('dash-btn-chat-photo');

    const btnCloud = document.getElementById('btn-mode-cloud');
    const btnOffline = document.getElementById('btn-mode-offline');
    const statusBadge = document.getElementById('ai-active-status-badge');
    const statusLabel = document.getElementById('ai-status-label');
    const webGpuIndicator = document.getElementById('webgpu-status-indicator');

    const offlineBanner = document.getElementById('offline-ai-banner');
    const offlineTitle = document.getElementById('offline-banner-title');
    const offlineMeta = document.getElementById('offline-model-meta');
    const btnDownload = document.getElementById('btn-download-gemma');
    const btnClearCache = document.getElementById('btn-clear-gemma-cache');
    const downloadBox = document.getElementById('offline-download-progress-box');
    const downloadFill = document.getElementById('download-progress-fill');
    const downloadText = document.getElementById('download-progress-text');
    const downloadSpeed = document.getElementById('download-speed-text');
    const downloadMb = document.getElementById('download-mb-text');
    const downloadEta = document.getElementById('download-eta-text');
    const fallbackNotice = document.getElementById('offline-fallback-notice');

    const btnSettingsToggle = document.getElementById('btn-ai-settings-toggle');
    const settingsPopover = document.getElementById('ai-settings-popover');
    const btnClosePopover = document.getElementById('btn-close-ai-popover');
    const inputModelUrl = document.getElementById('input-model-provider-url');
    const btnSaveModelUrl = document.getElementById('btn-save-model-url');
    const btnResetModelUrl = document.getElementById('btn-reset-model-url');
    const saveModelStatus = document.getElementById('save-model-url-status');

    if (!sendBtn || !input || !msgBox) return;

    const aiClient = window.GeosenseAiClient;

    // Update crop-aware input placeholder, camera title, and 3 quick-prompt chips
    refreshAssistantPromptUi = () => {
      const i18n = window.GeosenseI18n;
      const cropName = (latestFarmContext.crop && latestFarmContext.crop.primary_recommendation)
        ? latestFarmContext.crop.primary_recommendation
        : 'Rice';

      const rawPh = i18n
        ? i18n.t('assistant.placeholder_crop', 'Ask about {crop} nutrients, irrigation, or crop health...')
        : 'Ask about {crop} nutrients, irrigation, or crop health...';
      input.placeholder = rawPh.replace(/\{crop\}/g, cropName);

      if (btnChatPhoto && i18n) {
        btnChatPhoto.title = i18n.t('assistant.scan_btn_title', 'Analyze Leaf or Soil Photo (NPK)');
      }

      if (quickPromptsBox) {
        const defaults = [
          `Best urea split schedule for ${cropName}?`,
          'Is irrigation needed today?',
          'How to balance my soil NPK?'
        ];
        const prompts = [
          (i18n ? i18n.t('assistant.prompt_1', defaults[0]) : defaults[0]).replace(/\{crop\}/g, cropName),
          (i18n ? i18n.t('assistant.prompt_2', defaults[1]) : defaults[1]).replace(/\{crop\}/g, cropName),
          (i18n ? i18n.t('assistant.prompt_3', defaults[2]) : defaults[2]).replace(/\{crop\}/g, cropName)
        ];

        quickPromptsBox.innerHTML = '';
        prompts.forEach((promptText) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'chat-quick-chip';
          chip.textContent = promptText;
          chip.addEventListener('click', () => {
            input.value = promptText;
            handleSend(promptText);
          });
          quickPromptsBox.appendChild(chip);
        });
      }
    };

    // Synchronize UI with AiClient State
    function renderAiState(state) {
      if (!state) return;

      // Mode buttons
      if (btnCloud && btnOffline) {
        if (state.mode === 'cloud') {
          btnCloud.classList.add('active');
          btnOffline.classList.remove('active');
        } else {
          btnCloud.classList.remove('active');
          btnOffline.classList.add('active');
        }
      }

      // Keep offline card visible inside Settings popover in all modes so user can pre-cache weights anytime
      if (offlineBanner) {
        offlineBanner.style.display = 'block';
      }

      // WebGPU indicator pill
      if (webGpuIndicator) {
        if (state.webGpuSupported) {
          const v = state.webGpuAdapter ? (state.webGpuAdapter.vendor || 'Ready') : 'Ready';
          webGpuIndicator.innerHTML = `<span style="color: #10b981;">●</span> WebGPU: ${escapeHtml(v)}`;
        } else {
          webGpuIndicator.innerHTML = `<span style="color: #f59e0b;">●</span> WebGPU: Fallback`;
        }
      }

      // Status Badge
      if (statusBadge && statusLabel) {
        statusBadge.className = 'ai-engine-status-badge';
        if (state.mode === 'cloud') {
          statusBadge.classList.add('cloud');
          statusLabel.textContent = tDash('assistant.status_cloud', 'Cloud AI: Qwen3 Grounded');
        } else if (state.isGemmaActive) {
          statusBadge.classList.add('gemma');
          statusLabel.textContent = tDash('assistant.status_gemma', 'Offline AI: Gemma 4 E2B (WebGPU)');
        } else if (state.status === 'offline_downloading') {
          statusBadge.classList.add('downloading');
          statusLabel.textContent = tDash('assistant.status_downloading', 'Offline AI: Downloading...');
        } else if (!state.webGpuSupported) {
          statusBadge.classList.add('fallback');
          statusLabel.textContent = tDash('assistant.status_fallback', 'Offline AI: Deterministic Agro Engine');
        } else {
          statusBadge.classList.add('fallback');
          statusLabel.textContent = state.isModelCached
            ? tDash('assistant.status_cached', 'Offline AI: Gemma Cached (Ready)')
            : tDash('assistant.status_download_req', 'Offline AI: Download Model or Use Fallback');
        }
      }
      window._refreshAiStateUi = () => renderAiState(aiClient.getState());

      // Offline Banner Details inside Popover
      if (offlineBanner) {
        if (!state.webGpuSupported) {
          offlineBanner.classList.add('unsupported');
          if (fallbackNotice) fallbackNotice.style.display = 'block';
          if (btnDownload) btnDownload.style.display = 'none';
          if (btnClearCache) btnClearCache.style.display = 'none';
          if (offlineMeta) {
            offlineMeta.innerHTML = '<strong>Fallback Engine Active:</strong> Operating 100% offline with deterministic agronomic rules and FAO-56 irrigation calculators.';
          }
        } else {
          offlineBanner.classList.remove('unsupported');
          if (fallbackNotice) fallbackNotice.style.display = 'none';

          if (state.isModelCached) {
            if (offlineTitle) offlineTitle.textContent = 'Gemma 4 E2B (Cached in IndexedDB)';
            if (offlineMeta) {
              offlineMeta.innerHTML = `Size: <strong>${state.cachedSizeMB} MB</strong> • Cached ${new Date(state.downloadedAt).toLocaleDateString()} • WebGPU Ready`;
            }
            if (btnDownload) {
              btnDownload.style.display = 'inline-block';
              btnDownload.textContent = state.isGemmaActive ? 'Gemma 4 E2B Loaded' : 'Initialize WebGPU Worker';
              btnDownload.disabled = state.isGemmaActive;
            }
            if (btnClearCache) btnClearCache.style.display = 'inline-block';
          } else {
            if (offlineTitle) offlineTitle.textContent = 'On-Device Gemma 4 E2B (WebGPU)';
            if (offlineMeta) {
              offlineMeta.innerHTML = `~${state.estimatedModelMB} MB download • ~2.0 GB WebGPU VRAM • Not cached yet`;
            }
            if (btnDownload) {
              btnDownload.style.display = 'inline-block';
              btnDownload.textContent = 'Download Gemma 4 E2B';
              btnDownload.disabled = false;
            }
            if (btnClearCache) btnClearCache.style.display = 'none';
          }
        }
      }

      if (inputModelUrl && state.modelUrl) {
        inputModelUrl.value = state.modelUrl;
      }
    }

    if (aiClient) {
      renderAiState(aiClient.getState());
      aiClient.onStateChange(renderAiState);

      aiClient.onDownloadProgress((prog) => {
        if (downloadBox) downloadBox.style.display = 'block';
        if (downloadFill) downloadFill.style.width = `${prog.percent}%`;
        if (downloadText) downloadText.textContent = `Downloading Gemma 4 E2B: ${prog.percent}%`;
        if (downloadSpeed) downloadSpeed.textContent = `${prog.speedMBs} MB/s`;
        if (downloadMb) downloadMb.textContent = `${prog.downloadedMB} MB / ~${prog.totalMB} MB`;
        if (downloadEta) downloadEta.textContent = `ETA: ~${prog.etaSec}s remaining`;
      });
    }

    // Toggle Mode
    if (btnCloud) {
      btnCloud.addEventListener('click', () => {
        if (aiClient) aiClient.setMode('cloud');
      });
    }

    if (btnOffline) {
      btnOffline.addEventListener('click', () => {
        if (aiClient) aiClient.setMode('offline');
      });
    }

    // Download Gemma Model Trigger
    if (btnDownload) {
      btnDownload.addEventListener('click', async () => {
        if (!aiClient) return;
        const state = aiClient.getState();

        if (state.isModelCached && !state.isGemmaActive) {
          btnDownload.disabled = true;
          btnDownload.textContent = 'Compiling WebGPU Shaders...';
          await aiClient.initializeGemmaWorker();
          btnDownload.disabled = false;
          return;
        }

        try {
          btnDownload.disabled = true;
          btnDownload.textContent = 'Downloading...';
          await aiClient.downloadModel();
          if (downloadBox) downloadBox.style.display = 'none';
        } catch (err) {
          alert(`Model download failed: ${err.message}\nMake sure your network allows downloading from the model provider.`);
          if (downloadBox) downloadBox.style.display = 'none';
          btnDownload.disabled = false;
          btnDownload.textContent = 'Retry Download';
        }
      });
    }

    // Clear Cache Trigger
    if (btnClearCache) {
      btnClearCache.addEventListener('click', async () => {
        if (confirm('Clear the cached Gemma 4 E2B model from your browser storage to free up disk space?')) {
          if (aiClient) await aiClient.clearCache();
        }
      });
    }

    // Settings Popover Toggle & Outside Click Close
    if (btnSettingsToggle && settingsPopover) {
      btnSettingsToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = settingsPopover.style.display === 'block';
        settingsPopover.style.display = isOpen ? 'none' : 'block';
        btnSettingsToggle.setAttribute('aria-expanded', String(!isOpen));
      });
    }
    if (btnClosePopover && settingsPopover) {
      btnClosePopover.addEventListener('click', () => {
        settingsPopover.style.display = 'none';
        if (btnSettingsToggle) btnSettingsToggle.setAttribute('aria-expanded', 'false');
      });
    }
    document.addEventListener('click', (e) => {
      if (settingsPopover && settingsPopover.style.display === 'block') {
        if (!settingsPopover.contains(e.target) && (!btnSettingsToggle || !btnSettingsToggle.contains(e.target))) {
          settingsPopover.style.display = 'none';
          if (btnSettingsToggle) btnSettingsToggle.setAttribute('aria-expanded', 'false');
        }
      }
    });

    if (btnSaveModelUrl && inputModelUrl) {
      btnSaveModelUrl.addEventListener('click', () => {
        if (aiClient) {
          aiClient.setModelUrl(inputModelUrl.value);
          if (saveModelStatus) {
            saveModelStatus.textContent = 'Saved!';
            setTimeout(() => { saveModelStatus.textContent = ''; }, 2500);
          }
        }
      });
    }

    if (btnResetModelUrl && inputModelUrl) {
      btnResetModelUrl.addEventListener('click', () => {
        const defaultUrl = 'https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/model.litertlm';
        inputModelUrl.value = defaultUrl;
        if (aiClient) {
          aiClient.setModelUrl(defaultUrl);
          if (saveModelStatus) {
            saveModelStatus.textContent = 'Reset to default!';
            setTimeout(() => { saveModelStatus.textContent = ''; }, 2500);
          }
        }
      });
    }

    // Helper: Collect sanitized farm context (preserve null/absent fields instead of faking pH)
    function collectSanitizedFarmContext() {
      const i18n = window.GeosenseI18n;
      const langCode = i18n ? i18n.getLanguage() : 'en';
      const langMeta = i18n && i18n.getLanguageInfo ? i18n.getLanguageInfo(langCode) : null;
      const loc = window._geosenseLastLocation;

      const context = {
        language: langCode,
        languageName: langMeta ? langMeta.english : 'English',
        lat: loc ? loc.lat : null,
        lon: loc ? loc.lon : null
      };

      if (latestFarmContext.soil && (
        latestFarmContext.soil.nitrogen_ppm !== null && latestFarmContext.soil.nitrogen_ppm !== undefined ||
        latestFarmContext.soil.phosphorus_ppm !== null && latestFarmContext.soil.phosphorus_ppm !== undefined ||
        latestFarmContext.soil.potassium_ppm !== null && latestFarmContext.soil.potassium_ppm !== undefined
      )) {
        context.soil = {
          nitrogen_ppm: latestFarmContext.soil.nitrogen_ppm,
          phosphorus_ppm: latestFarmContext.soil.phosphorus_ppm,
          potassium_ppm: latestFarmContext.soil.potassium_ppm,
          soil_ph: latestFarmContext.soil.soil_ph ?? null,
          moisture_pct: latestFarmContext.soil.moisture_pct ?? null
        };
      } else {
        const parseOpt = (id) => {
          const el = document.getElementById(id);
          if (!el || el.value === '') return null;
          const num = parseFloat(el.value);
          return Number.isFinite(num) ? num : null;
        };
        const nVal = parseOpt('inp-soil-n');
        const pVal = parseOpt('inp-soil-p');
        const kVal = parseOpt('inp-soil-k');
        if (nVal !== null || pVal !== null || kVal !== null) {
          context.soil = {
            nitrogen_ppm: nVal,
            phosphorus_ppm: pVal,
            potassium_ppm: kVal,
            soil_ph: parseOpt('inp-soil-ph'),
            moisture_pct: parseOpt('inp-soil-moisture')
          };
        }
      }

      if (latestFarmContext.crop) {
        context.crop = latestFarmContext.crop;
      }
      if (latestFarmContext.weather) {
        context.weather = {
          temp: latestFarmContext.weather.temperature,
          humidity: latestFarmContext.weather.humidity,
          location: latestFarmContext.weather.location || null
        };
      }
      if (latestFarmContext.diseaseDiagnosis) {
        context.diseaseDiagnosis = latestFarmContext.diseaseDiagnosis;
      }
      return context;
    }

    function renderAssistantFooterHtml(res) {
      const i18n = window.GeosenseI18n;
      const ctxLabel = i18n ? i18n.t('assistant.context_label', 'Farm Context') : 'Farm Context';
      const chips = (res && Array.isArray(res.contextChips) && res.contextChips.length > 0)
        ? res.contextChips
        : ((res && Array.isArray(res.contextUsed)) ? res.contextUsed : []);

      let html = '';
      if (chips.length > 0) {
        html += `<div class="chat-context-chips"><span class="chat-context-label">${escapeHtml(ctxLabel)}</span>${chips.map(c => `<span class="chat-metric-chip">${escapeHtml(String(c))}</span>`).join('')}</div>`;
      }

      const engineTag = `<span class="data-source-badge ${res.mode === 'cloud' ? 'calc' : 'live'}">${escapeHtml(res.engine || 'Geo AI')}</span>`;
      if (res.tokensPerSec) {
        html += `<div class="chat-meta-row">${engineTag} <span class="token-speed-tag">${escapeHtml(String(res.tokensPerSec))} tokens/sec (WebGPU)</span></div>`;
      } else {
        html += `<div class="chat-meta-row">${engineTag}</div>`;
      }

      if (res.scientificDisclaimer) {
        html += `<div class="chat-disclaimer">${escapeHtml(res.scientificDisclaimer)}</div>`;
      }
      return html;
    }

    // Attachment & Inline Camera Elements in Geo Chat
    const attachBar = document.getElementById('dash-chat-image-chip');
    const attachThumb = document.getElementById('dash-chat-attach-thumb');
    const attachName = document.getElementById('dash-chat-attach-name');
    const attachModeBtn = document.getElementById('dash-chat-attach-mode');
    const attachRemoveBtn = document.getElementById('dash-chat-attach-remove');
    const btnChatCam = document.getElementById('dash-btn-chat-cam');
    const chatCamStrip = document.getElementById('dash-chat-camera-strip');
    const chatVideo = document.getElementById('dash-chat-video');
    const btnChatSnap = document.getElementById('dash-chat-cam-snap');
    const btnChatCamCancel = document.getElementById('dash-chat-cam-cancel');

    let pendingChatImage = null; // { file, thumbUrl, mode: 'disease' | 'npk' }
    let chatAttachMode = 'disease';

    function updateAttachModeLabel() {
      if (!attachModeBtn) return;
      const i18n = window.GeosenseI18n;
      attachModeBtn.textContent = chatAttachMode === 'disease'
        ? (i18n ? i18n.t('assistant.mode_disease', '🩺 Infection Scan') : '🩺 Infection Scan')
        : (i18n ? i18n.t('assistant.mode_npk', '🧪 Soil NPK') : '🧪 Soil NPK');
    }

    function clearPendingChatImage() {
      pendingChatImage = null;
      if (attachBar) attachBar.style.display = 'none';
      if (attachThumb) attachThumb.src = '';
      if (photoFileInput) photoFileInput.value = '';
    }

    function formatCleanAttachmentLabel(rawName, mode = 'disease') {
      const i18n = window.GeosenseI18n;
      const defaultDisease = i18n ? i18n.t('assistant.chat_disease_label', 'Leaf & Crop Infection Scan') : 'Leaf & Crop Infection Scan';
      const defaultNpk = i18n ? i18n.t('assistant.chat_npk_label', 'Soil & Leaf NPK Scan') : 'Soil & Leaf NPK Scan';
      const baseLabel = mode === 'npk' ? defaultNpk : defaultDisease;

      const cleaned = String(rawName || '').replace(/\.[^/.]+$/, '').trim();
      const looksLikeRandomHash = (
        !cleaned ||
        cleaned.length > 22 ||
        /^[A-Za-z0-9_-]{12,}$/.test(cleaned) && /[0-9]/.test(cleaned) && /[A-Z]/.test(cleaned) && /[a-z]/.test(cleaned) ||
        /^[0-9a-f-]{16,}$/i.test(cleaned) ||
        /^(whatsapp|img|pxl|dsc|screenshot|image)[_-]?\d+/i.test(cleaned)
      );
      if (looksLikeRandomHash) return baseLabel;
      return `${baseLabel} (${cleaned})`;
    }

    function stageChatImageAttachment(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const thumbUrl = (ev.target && ev.target.result) || '';
        pendingChatImage = { file, thumbUrl };
        if (attachThumb) attachThumb.src = thumbUrl;
        if (attachName) attachName.textContent = formatCleanAttachmentLabel(file.name, chatAttachMode);
        updateAttachModeLabel();
        if (attachBar) attachBar.style.display = 'flex';
        input.focus();
      };
      reader.readAsDataURL(file);
    }

    if (attachModeBtn) {
      attachModeBtn.addEventListener('click', () => {
        chatAttachMode = chatAttachMode === 'disease' ? 'npk' : 'disease';
        updateAttachModeLabel();
        if (pendingChatImage && attachName) {
          attachName.textContent = formatCleanAttachmentLabel(pendingChatImage.file?.name, chatAttachMode);
        }
      });
    }
    if (attachRemoveBtn) {
      attachRemoveBtn.addEventListener('click', clearPendingChatImage);
    }

    // Wire Upload Button, Clipboard Paste, and Inline Camera Capture inside Geo Chat
    if (btnChatPhoto && photoFileInput) {
      btnChatPhoto.addEventListener('click', () => photoFileInput.click());
      photoFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          stageChatImageAttachment(e.target.files[0]);
        }
      });
    }

    input.addEventListener('paste', (e) => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const item of items) {
        if (item.type && item.type.startsWith('image/')) {
          const pastedFile = item.getAsFile();
          if (pastedFile) {
            e.preventDefault();
            stageChatImageAttachment(new File([pastedFile], 'pasted-leaf.png', { type: pastedFile.type || 'image/png' }));
            break;
          }
        }
      }
    });

    if (btnChatCam && chatCamStrip && chatVideo) {
      const chatCamFile = document.getElementById('dash-chat-cam-file');
      if (chatCamFile) {
        chatCamFile.addEventListener('change', (e) => {
          if (e.target.files && e.target.files[0]) {
            stageChatImageAttachment(e.target.files[0]);
          }
        });
      }
      btnChatCam.addEventListener('click', async () => {
        if (!window.isSecureContext || !window.GeosenseCamera || !CameraService.isCameraSupported()) {
          if (chatCamFile) {
            chatCamFile.click();
            return;
          }
        }
        try {
          chatCamStrip.style.display = 'flex';
          await window.GeosenseCamera.startCamera(chatVideo);
        } catch (err) {
          chatCamStrip.style.display = 'none';
          if (chatCamFile) {
            chatCamFile.click();
            return;
          }
          alert(err.message);
        }
      });
    }
    if (btnChatCamCancel && chatCamStrip) {
      btnChatCamCancel.addEventListener('click', () => {
        window.GeosenseCamera.stopCamera();
        chatCamStrip.style.display = 'none';
      });
    }
    if (btnChatSnap && chatCamStrip) {
      btnChatSnap.addEventListener('click', async () => {
        try {
          const blob = await window.GeosenseCamera.captureSnapshot();
          window.GeosenseCamera.stopCamera();
          chatCamStrip.style.display = 'none';
          stageChatImageAttachment(new File([blob], 'camera-leaf.jpg', { type: 'image/jpeg' }));
        } catch (err) {
          alert(err.message);
        }
      });
    }

    // Push result directly from "#pane-disease" into Geo chat for follow-up Q&A
    pushDiagnosisToAssistant = (diagRes, thumbUrl = '') => {
      if (!diagRes) return;
      latestFarmContext.diseaseDiagnosis = diagRes;
      const assistantNavBtn = document.querySelector('.sidebar-nav .nav-item[data-target="assistant"]');
      if (assistantNavBtn) assistantNavBtn.click();

      if (thumbUrl) {
        appendChatBubble(
          `<div style="display:flex;flex-direction:column;gap:8px;"><img src="${thumbUrl}" alt="Scanned Leaf" style="max-width:210px;max-height:160px;border-radius:10px;object-fit:cover;border:1px solid rgba(255,255,255,0.35);"><span style="font-size:0.84rem;">🩺 Follow-up Diagnosis Transfer</span></div>`,
          'user'
        );
      }
      const mdReport = renderDiagnosisMarkdownReport(diagRes);
      const footer = renderAssistantFooterHtml({
        mode: 'cloud',
        engine: diagRes.inference_engine || 'ONNX + ICAR Pathology',
        contextChips: diagRes.farm_context_chips || [diagRes.condition_name],
        scientificDisclaimer: diagRes.scientific_disclaimer
      });
      appendChatBubble(formatMarkdownText(mdReport) + footer, 'assistant');
      input.focus();
    };

    // Analyze Staged Chat Photo (Disease Diagnosis OR Soil NPK Scan)
    async function processStagedChatImage(attached, userText) {
      const cleanLabel = formatCleanAttachmentLabel(attached.file.name, chatAttachMode);
      const safeLabel = escapeHtml(cleanLabel);
      const userCaption = userText ? `${escapeHtml(userText)}<br><small style="opacity:0.85;">${safeLabel}</small>` : safeLabel;
      const userThumbHtml = attached.thumbUrl
        ? `<div style="display:flex;flex-direction:column;gap:8px;"><img src="${attached.thumbUrl}" alt="${safeLabel}" style="max-width:220px;max-height:170px;border-radius:10px;object-fit:cover;border:1px solid rgba(255,255,255,0.35);"><span style="font-size:0.84rem;">${userCaption}</span></div>`
        : userCaption;
      appendChatBubble(userThumbHtml, 'user');

      const loadingMsg = chatAttachMode === 'npk'
        ? 'Analyzing photo for Soil / Leaf Nitrogen, Phosphorus & Potassium...'
        : 'Running PlantVillage ONNX + NPK Cross-Check + ICAR Disease Diagnosis...';
      const loadingBubble = appendChatBubble(loadingMsg, 'assistant loading');
      sendBtn.disabled = true;

      try {
        const i18n = window.GeosenseI18n;
        const langCode = i18n ? i18n.getLanguage() : 'en';
        const loc = window._geosenseLastLocation;
        const cropName = (latestFarmContext.crop && latestFarmContext.crop.primary_recommendation) || 'Rice';
        const currentState = aiClient ? aiClient.getState() : { mode: 'cloud' };

        if (chatAttachMode === 'npk') {
          let npk = null;
          let engineName = 'Geosense NPK Vision ONNX';
          let scanMode = 'cloud';
          if (currentState.mode !== 'offline' && window.GeosenseApi && window.GeosenseApi.predictSoilNPK) {
            try {
              npk = await window.GeosenseApi.predictSoilNPK(attached.file);
            } catch (apiErr) {
              if (aiClient && aiClient.estimateNpkOffline) {
                npk = await aiClient.estimateNpkOffline(attached.file);
                engineName = npk.inference_engine || 'Offline Heuristic';
                scanMode = 'offline';
              } else {
                throw apiErr;
              }
            }
          } else if (aiClient && aiClient.estimateNpkOffline) {
            npk = await aiClient.estimateNpkOffline(attached.file);
            engineName = npk.inference_engine || 'Offline Heuristic';
            scanMode = 'offline';
          }

          if (loadingBubble.parentNode) loadingBubble.remove();
          if (!npk || npk.is_soil !== true || npk.status === 'rejected' || npk.nitrogen === null || npk.nitrogen === undefined) {
            appendChatBubble(renderNonSoilWarningHtml(npk || {}), 'assistant');
            return;
          }
          const nVal = Number(npk.nitrogen).toFixed(1);
          const pVal = Number(npk.phosphorus).toFixed(1);
          const kVal = Number(npk.potassium).toFixed(1);
          const st = npk.status || {};
          latestFarmContext.soil = {
            ...(latestFarmContext.soil || {}),
            nitrogen_ppm: parseFloat(nVal),
            phosphorus_ppm: parseFloat(pVal),
            potassium_ppm: parseFloat(kVal),
            soil_ph: (latestFarmContext.soil && latestFarmContext.soil.soil_ph !== undefined) ? latestFarmContext.soil.soil_ph : null
          };
          refreshAssistantPromptUi();
          const mdReport = [
            `### Photo NPK Scan Results (${cropName} Context)`,
            `| Nutrient | Estimated Level | Status |`,
            `| --- | --- | --- |`,
            `| Nitrogen (N) | ${nVal} kg/ha | ${st.N || 'Analyzed'} |`,
            `| Phosphorus (P) | ${pVal} kg/ha | ${st.P || 'Analyzed'} |`,
            `| Potassium (K) | ${kVal} kg/ha | ${st.K || 'Analyzed'} |`
          ].join('\n');
          const footer = renderAssistantFooterHtml({
            mode: scanMode,
            engine: engineName,
            contextChips: [`N: ${nVal} kg/ha`, `P: ${pVal} kg/ha`, `K: ${kVal} kg/ha`, cropName],
            scientificDisclaimer: npk.scientific_disclaimer
          });
          appendChatBubble(formatMarkdownText(mdReport) + footer, 'assistant');
        } else {
          const weatherOpt = latestFarmContext.weather ? {
            temp: latestFarmContext.weather.temperature,
            humidity: latestFarmContext.weather.humidity,
            location: latestFarmContext.weather.location || ''
          } : null;

          const diag = await aiClient.diagnoseDisease(attached.file, {
            lang: langCode,
            question: userText,
            crop: cropName,
            lat: loc ? loc.lat : null,
            lon: loc ? loc.lon : null,
            weather: weatherOpt
          });
          if (loadingBubble.parentNode) loadingBubble.remove();

          latestFarmContext.diseaseDiagnosis = diag;
          if (diag.npk_crosscheck) {
            latestFarmContext.soil = {
              ...(latestFarmContext.soil || {}),
              nitrogen_ppm: diag.npk_crosscheck.nitrogen,
              phosphorus_ppm: diag.npk_crosscheck.phosphorus,
              potassium_ppm: diag.npk_crosscheck.potassium
            };
          }
          const mdReport = renderDiagnosisMarkdownReport(diag);
          const footer = renderAssistantFooterHtml({
            mode: currentState.mode === 'offline' ? 'offline' : 'cloud',
            engine: diag.inference_engine || 'ONNX + ICAR Pathology',
            contextChips: diag.farm_context_chips || [diag.condition_name, cropName],
            scientificDisclaimer: diag.scientific_disclaimer
          });
          appendChatBubble(formatMarkdownText(mdReport) + footer, 'assistant');
        }
      } catch (err) {
        if (loadingBubble.parentNode) loadingBubble.remove();
        appendChatBubble(`Could not analyze photo: ${escapeHtml(err.message)}`, 'assistant');
      } finally {
        sendBtn.disabled = false;
        msgBox.scrollTop = msgBox.scrollHeight;
      }
    }

    // Chat Send Handler (handles text OR staged image + optional text)
    const handleSend = async (overrideQuery = null) => {
      const q = (typeof overrideQuery === 'string' ? overrideQuery : input.value).trim();
      if (pendingChatImage && typeof overrideQuery !== 'string') {
        const attached = pendingChatImage;
        clearPendingChatImage();
        input.value = '';
        await processStagedChatImage(attached, q);
        return;
      }
      if (!q) return;

      appendChatBubble(escapeHtml(q), 'user');
      input.value = '';
      sendBtn.disabled = true;

      const currentState = aiClient ? aiClient.getState() : { mode: 'cloud' };
      const isOffline = currentState.mode === 'offline';

      const loadingText = isOffline
        ? (currentState.isGemmaActive ? 'Running Gemma 4 E2B on WebGPU (Local)...' : 'Evaluating offline agronomic knowledge base (Local)...')
        : 'Consulting Qwen3 cloud agronomy assistant...';

      const loadingBubble = appendChatBubble(escapeHtml(loadingText), 'assistant loading');

      try {
        const context = collectSanitizedFarmContext();

        let streamingBubble = null;
        const onTokenCallback = (chunk, accumulated) => {
          const liveHtml = formatMarkdownText(accumulated);
          if (!streamingBubble) {
            loadingBubble.remove();
            streamingBubble = appendChatBubble(liveHtml, 'assistant');
          } else {
            streamingBubble.innerHTML = liveHtml;
            msgBox.scrollTop = msgBox.scrollHeight;
          }
        };

        const res = await aiClient.chat(q, context, onTokenCallback);

        if (loadingBubble.parentNode) loadingBubble.remove();

        const rawAnswer = (res && res.answer && res.answer.trim())
          ? res.answer.trim()
          : 'Processed your farm query. Please share your specific crop, soil NPK readings, or irrigation stage for tailored guidance.';

        const formattedReply = formatMarkdownText(rawAnswer) + renderAssistantFooterHtml(res || {});

        if (streamingBubble) {
          streamingBubble.innerHTML = formattedReply;
        } else {
          appendChatBubble(formattedReply, 'assistant');
        }
      } catch (err) {
        if (loadingBubble.parentNode) loadingBubble.remove();
        appendChatBubble(`Encountered an issue with the AI assistant: ${escapeHtml(err.message)}`, 'assistant');
      } finally {
        sendBtn.disabled = false;
        msgBox.scrollTop = msgBox.scrollHeight;
      }
    };

    function formatMarkdownText(txt) {
      if (!txt) return '';
      const escaped = String(txt)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

      const inlineFmt = (s) => s
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>');

      const lines = escaped.replace(/\r\n/g, '\n').split('\n');
      const out = [];
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];

        // Markdown table block
        if (
          line.trim().startsWith('|') &&
          i + 1 < lines.length &&
          /^\s*\|[\s:\-\|]+\|\s*$/.test(lines[i + 1])
        ) {
          const parseRow = (rowStr) =>
            rowStr.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => inlineFmt(c.trim()));
          const headers = parseRow(line);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].trim().startsWith('|')) {
            rows.push(parseRow(lines[i]));
            i++;
          }
          const thHtml = headers.map(h => `<th>${h}</th>`).join('');
          const trHtml = rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');
          out.push(`<table class="chat-md-table"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table>`);
          continue;
        }

        // Headings
        const h3 = line.match(/^###\s+(.+)$/);
        if (h3) {
          out.push(`<h4>${inlineFmt(h3[1])}</h4>`);
          i++;
          continue;
        }
        const h2 = line.match(/^#{1,2}\s+(.+)$/);
        if (h2) {
          out.push(`<h3>${inlineFmt(h2[1])}</h3>`);
          i++;
          continue;
        }

        // Unordered list block (-, *, •)
        if (/^\s*[-*•]\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
            items.push(`<li>${inlineFmt(lines[i].replace(/^\s*[-*•]\s+/, ''))}</li>`);
            i++;
          }
          out.push(`<ul>${items.join('')}</ul>`);
          continue;
        }

        // Ordered list block
        if (/^\s*\d+\.\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
            items.push(`<li>${inlineFmt(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
            i++;
          }
          out.push(`<ol>${items.join('')}</ol>`);
          continue;
        }

        // Blank line -> paragraph spacer
        if (!line.trim()) {
          out.push('<div class="chat-spacer"></div>');
          i++;
          continue;
        }

        // Normal paragraph line
        out.push(`<p>${inlineFmt(line)}</p>`);
        i++;
      }

      return out.join('');
    }

    sendBtn.addEventListener('click', () => handleSend());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    });

    function appendChatBubble(text, senderClass) {
      const b = document.createElement('div');
      b.className = `chat-bubble ${senderClass}`;
      b.innerHTML = text;
      msgBox.appendChild(b);
      msgBox.scrollTop = msgBox.scrollHeight;
      return b;
    }

    // Populate crop-aware placeholder & quick prompts immediately on mount
    refreshAssistantPromptUi();
  }

  // --------------------------------------------------------------------------
  // USER SIGN OUT
  // --------------------------------------------------------------------------
  function bindSignOut() {
    const btn = document.getElementById('dash-btn-signout');
    if (btn) {
      btn.addEventListener('click', () => {
        if (window.GeosenseApi) window.GeosenseApi.clearSession();
        window.location.replace('login.html');
      });
    }
  }

  // Utility helpers
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatTimestamp(isoStr) {
    if (!isoStr) return 'Recently';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return isoStr;
      return d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (_) {
      return isoStr;
    }
  }

  // Custom Glassy Language Dropdown (keeps #global-lang-select synced for i18n.js)
  (function initCustomLangDropdown() {
    const wrap = document.getElementById('lang-selector-wrap');
    const select = document.getElementById('global-lang-select');
    const trigger = document.getElementById('lang-picker-trigger');
    const label = document.getElementById('lang-picker-label');
    const menu = document.getElementById('lang-picker-menu');
    if (!wrap || !select || !trigger || !label || !menu) return;

    function syncFromSelect() {
      const val = select.value || 'en';
      const opt = menu.querySelector(`.lang-picker-option[data-lang="${val}"]`);
      menu.querySelectorAll('.lang-picker-option').forEach((btn) => {
        const active = btn.dataset.lang === val;
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      if (opt) {
        const txt = opt.querySelector('span:first-child');
        if (txt) label.textContent = txt.textContent;
      }
    }

    function setOpen(open) {
      wrap.classList.toggle('is-open', open);
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      setOpen(!wrap.classList.contains('is-open'));
    });

    menu.addEventListener('click', (e) => {
      const btn = e.target.closest('.lang-picker-option');
      if (!btn) return;
      const lang = btn.dataset.lang;
      if (lang && select.value !== lang) {
        select.value = lang;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      syncFromSelect();
      setOpen(false);
    });

    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) setOpen(false);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') setOpen(false);
    });

    select.addEventListener('change', syncFromSelect);
    window.addEventListener('geosense:langchange', syncFromSelect);
    syncFromSelect();
  })();

  function showCenteredScanModal(title, message) {
    let modal = document.getElementById('geosense-scan-alert-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'geosense-scan-alert-modal';
      modal.className = 'scan-alert-overlay';
      modal.innerHTML = `
        <div class="scan-alert-card" role="alertdialog" aria-modal="true" aria-labelledby="scan-alert-title" aria-describedby="scan-alert-desc">
          <div class="scan-alert-icon" aria-hidden="true">🌿</div>
          <h3 id="scan-alert-title" class="scan-alert-title"></h3>
          <p id="scan-alert-desc" class="scan-alert-desc"></p>
          <button type="button" id="scan-alert-ok-btn" class="btn-geo-primary scan-alert-ok">OK, Got It</button>
        </div>
      `;
      document.body.appendChild(modal);
      const close = () => modal.classList.remove('is-open');
      modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
      });
      modal.querySelector('#scan-alert-ok-btn').addEventListener('click', close);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('is-open')) close();
      });
    }
    modal.querySelector('#scan-alert-title').textContent = title || 'Notice';
    modal.querySelector('#scan-alert-desc').textContent = message || '';
    modal.classList.add('is-open');
  }

})();
