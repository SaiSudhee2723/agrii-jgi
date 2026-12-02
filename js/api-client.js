/**
 * Geosense API Client
 * Reusable fetch wrapper for FastAPI backend endpoints & Supabase Auth.
 * Never exposes service-role keys; uses standard JWT Bearer tokens and anon keys.
 */

const _isLocalHost = typeof window !== 'undefined' && ['localhost', '127.0.0.1', ''].includes(window.location.hostname);
const API_CONFIG = {
  BASE_URL:
    (typeof window !== 'undefined' && window.GEOSENSE_API_URL) ||
    (typeof window !== 'undefined' && !_isLocalHost
      ? `${window.location.origin}/api/v1`
      : 'http://127.0.0.1:8001/api/v1'),
  GOOGLE_CLIENT_ID:
    window.GEOSENSE_GOOGLE_CLIENT_ID ||
    '464746964300-kadvl4qnfnfba69k390tcfd9gtgoljoc.apps.googleusercontent.com',
  AUTH_TOKEN_KEY: 'geosense_auth_token',
  USER_DATA_KEY: 'geosense_user_data'
};

class ApiClient {
  static getToken() {
    return localStorage.getItem(API_CONFIG.AUTH_TOKEN_KEY) || sessionStorage.getItem(API_CONFIG.AUTH_TOKEN_KEY);
  }

  static setSession(token, user, remember = true) {
    // Store in localStorage when "Keep me signed in" is checked; sessionStorage otherwise
    const target = remember ? window.localStorage : window.sessionStorage;
    const other = remember ? window.sessionStorage : window.localStorage;
    try {
      other.removeItem(API_CONFIG.AUTH_TOKEN_KEY);
      other.removeItem(API_CONFIG.USER_DATA_KEY);
      localStorage.setItem('geosense_remember_me', remember ? '1' : '0');
    } catch (_) {}
    if (token) target.setItem(API_CONFIG.AUTH_TOKEN_KEY, token);
    if (user) target.setItem(API_CONFIG.USER_DATA_KEY, JSON.stringify(user));
  }

  static clearSession() {
    localStorage.removeItem(API_CONFIG.AUTH_TOKEN_KEY);
    localStorage.removeItem(API_CONFIG.USER_DATA_KEY);
    sessionStorage.removeItem(API_CONFIG.AUTH_TOKEN_KEY);
    sessionStorage.removeItem(API_CONFIG.USER_DATA_KEY);
    if (window._supabaseInstance && window._supabaseInstance.auth) {
      try {
        window._supabaseInstance.auth.signOut();
      } catch (_) {}
    }
  }

  static getUser() {
    const data = localStorage.getItem(API_CONFIG.USER_DATA_KEY) || sessionStorage.getItem(API_CONFIG.USER_DATA_KEY);
    if (!data) return null;
    try {
      return JSON.parse(data);
    } catch (_) {
      return null;
    }
  }

  static getAuthBaseUrl() {
    return API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api/auth';
  }

  static async authRequest(path, options = {}) {
    return this.request(path, options, this.getAuthBaseUrl());
  }

  static async request(endpoint, options = {}, baseUrlOverride = null) {
    const base = baseUrlOverride || API_CONFIG.BASE_URL;
    const url = `${base}${endpoint}`;
    const headers = { ...(options.headers || {}) };

    const token = this.getToken();
    if (token && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    if (!(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const { timeoutMs, ...fetchOpts } = options;
    let controller = null;
    let timer = null;
    if (timeoutMs && typeof AbortController !== 'undefined' && !fetchOpts.signal) {
      controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeoutMs);
      fetchOpts.signal = controller.signal;
    }

    const config = {
      ...fetchOpts,
      headers
    };

    try {
      const response = await fetch(url, config);

      if (!response.ok) {
        let errorDetail = `HTTP Error ${response.status}: ${response.statusText}`;
        try {
          const errData = await response.json();
          errorDetail = errData.detail || errorDetail;
        } catch (_) {}
        throw new Error(errorDetail);
      }

      return await response.json();
    } catch (error) {
      console.error(`API Error on ${endpoint}:`, error);
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // --- Module 1: Soil Analysis ---
  static async analyzeSoilImage(imageFile, options = {}) {
    const activeLang = options.lang || (window.GeosenseI18n ? window.GeosenseI18n.getLanguage() : 'en') || 'en';
    const langInfo = (window.GeosenseI18n && window.GeosenseI18n.getLanguageInfo)
      ? window.GeosenseI18n.getLanguageInfo(activeLang)
      : { name: activeLang };
    const formData = new FormData();
    formData.append('file', imageFile);
    formData.append('lang', activeLang);
    if (langInfo.name) formData.append('language_name', langInfo.name);

    return this.request('/soil/analyze', {
      method: 'POST',
      body: formData
    });
  }

  static async predictSoilNPK(imageFileOrBase64, options = {}) {
    const activeLang = options.lang || (window.GeosenseI18n ? window.GeosenseI18n.getLanguage() : 'en') || 'en';
    const langInfo = (window.GeosenseI18n && window.GeosenseI18n.getLanguageInfo)
      ? window.GeosenseI18n.getLanguageInfo(activeLang)
      : { name: activeLang };

    if (typeof imageFileOrBase64 === 'string') {
      return this.request('/soil/predict-npk', {
        method: 'POST',
        body: JSON.stringify({
          image_base64: imageFileOrBase64,
          lang: activeLang,
          language_name: langInfo.name
        })
      });
    }
    const formData = new FormData();
    const filename = (imageFileOrBase64 && imageFileOrBase64.name) ? imageFileOrBase64.name : 'soil_scan.jpg';
    formData.append('file', imageFileOrBase64, filename);
    formData.append('lang', activeLang);
    if (langInfo.name) formData.append('language_name', langInfo.name);

    return this.request('/soil/predict-npk', {
      method: 'POST',
      body: formData
    });
  }

  static async submitManualSoilTest(testData) {
    return this.request('/soil/manual', {
      method: 'POST',
      body: JSON.stringify(testData)
    });
  }

  static async getSoilHistory() {
    return this.request('/soil/history', {
      method: 'GET'
    });
  }

  // --- Module 2: Crop Recommendation ---
  static async getCropRecommendation(data) {
    return this.request('/crop/recommend', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  }

  static async getCropHistory() {
    return this.request('/crop/history', {
      method: 'GET'
    });
  }

  // --- Module 3: Smart Irrigation ---
  static async calculateIrrigation(data) {
    return this.request('/irrigation/calculate', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  }

  static async getIrrigationHistory() {
    return this.request('/irrigation/history', {
      method: 'GET'
    });
  }

  // --- Dashboard Overview ---
  static async getDashboardOverview(lat = null, lon = null) {
    const params = new URLSearchParams();
    if (lat !== null && lat !== undefined) params.append('lat', lat);
    if (lon !== null && lon !== undefined) params.append('lon', lon);
    const qs = params.toString();
    return this.request(qs ? `/overview/stats?${qs}` : '/overview/stats', {
      method: 'GET'
    });
  }

  // --- Module 9: Crop Infection & Disease Scanner ---
  static async diagnoseCropDisease(imageFileOrBase64, options = {}) {
    const activeLang = options.lang || (window.GeosenseI18n ? window.GeosenseI18n.getLanguage() : 'en') || 'en';
    const langInfo = (window.GeosenseI18n && window.GeosenseI18n.getLanguageInfo)
      ? window.GeosenseI18n.getLanguageInfo(activeLang)
      : { name: activeLang };
    const { question = '', crop = '', lat = null, lon = null, weather = null } = options;

    if (typeof imageFileOrBase64 === 'string') {
      const payload = {
        image_base64: imageFileOrBase64,
        lang: activeLang,
        language_name: langInfo.name
      };
      if (question) payload.question = question;
      if (crop) payload.crop = crop;
      if (lat !== null && lat !== undefined) payload.lat = lat;
      if (lon !== null && lon !== undefined) payload.lon = lon;
      if (weather) payload.weather = weather;

      return this.request('/diagnose-disease', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    }

    const formData = new FormData();
    formData.append('file', imageFileOrBase64, imageFileOrBase64.name || 'crop-leaf.jpg');
    formData.append('lang', activeLang);
    if (langInfo.name) formData.append('language_name', langInfo.name);
    if (question) formData.append('question', question);
    if (crop) formData.append('crop', crop);
    if (lat !== null && lat !== undefined) formData.append('lat', String(lat));
    if (lon !== null && lon !== undefined) formData.append('lon', String(lon));

    return this.request('/diagnose-disease', {
      method: 'POST',
      body: formData
    });
  }

  // --- Module 8: AI Assistant ---
  static async chatWithAssistant(message, language = null, lat = null, lon = null, languageName = null, diagnosisContext = null) {
    const effLang = language || (window.GeosenseI18n ? window.GeosenseI18n.getLanguage() : 'en') || 'en';
    const langInfo = (window.GeosenseI18n && window.GeosenseI18n.getLanguageInfo)
      ? window.GeosenseI18n.getLanguageInfo(effLang)
      : { name: effLang };
    const body = {
      message,
      language: effLang,
      language_name: languageName || langInfo.name
    };
    if (lat !== null && lat !== undefined && lon !== null && lon !== undefined) {
      body.lat = lat;
      body.lon = lon;
    }
    if (diagnosisContext) {
      body.diagnosis_context = diagnosisContext;
    }
    return this.request('/assistant/chat', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  }

  // --- Module 4: Weather Intelligence ---
  static async getWeather(lat = null, lon = null, locationName = '', q = '') {
    const params = new URLSearchParams();
    if (lat !== null && lat !== undefined) params.append('lat', lat);
    if (lon !== null && lon !== undefined) params.append('lon', lon);
    if (locationName) params.append('location_name', locationName);
    if (q) params.append('q', q);
    const queryString = params.toString();
    const endpoint = queryString ? `/weather/current?${queryString}` : '/weather/current';
    return this.request(endpoint, {
      method: 'GET'
    });
  }

  // --- Module: Farm Location Intelligence & Maps ---
  static async listFarms() {
    return this.request('/farms', { method: 'GET' });
  }

  static async saveFarm(farmData) {
    return this.request('/farms', {
      method: 'POST',
      body: JSON.stringify(farmData)
    });
  }

  static async getFarm(farmId) {
    return this.request(`/farms/${encodeURIComponent(farmId)}`, { method: 'GET' });
  }

  static async updateFarm(farmId, farmData) {
    return this.request(`/farms/${encodeURIComponent(farmId)}`, {
      method: 'PUT',
      body: JSON.stringify(farmData)
    });
  }

  static async deleteFarm(farmId) {
    return this.request(`/farms/${encodeURIComponent(farmId)}`, { method: 'DELETE' });
  }

  // --- Module 5: Market Intelligence ---
  static async getMarketPrices(commodity, state, mandi) {
    const params = new URLSearchParams();
    if (commodity) params.append('commodity', commodity);
    if (state) params.append('state', state);
    if (mandi) params.append('mandi', mandi);
    return this.request(`/market/prices?${params.toString()}`, {
      method: 'GET'
    });
  }

  static async getCommodityAnalysis(commodity = 'Wheat', loc = {}) {
    return this.getMandiPrices({ commodity, ...loc });
  }

  static async getMandiPrices(options = {}) {
    const params = new URLSearchParams();
    params.append('commodity', options.commodity || 'Wheat');
    if (options.state) params.append('state', options.state);
    if (options.district) params.append('district', options.district);
    if (options.city) params.append('city', options.city);
    if (options.lat !== null && options.lat !== undefined) params.append('lat', options.lat);
    if (options.lon !== null && options.lon !== undefined) params.append('lon', options.lon);
    if (options.refresh) params.append('refresh', 'true');
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    return this.request(`/mandi-prices?${params.toString()}`, { method: 'GET' }, apiRoot);
  }

  // --- Module 6: Shared Multi-User Community ---
  static _getCommunityActor() {
    const u = this.getUser() || {};
    const meta = u.user_metadata || {};
    return {
      author_name: u.full_name || meta.full_name || meta.name || (u.is_guest ? 'Guest Farmer' : 'Farmer Member'),
      author_email: u.email || (u.id || 'guest@geosense.local'),
      author_location: u.region || meta.region || ''
    };
  }

  static async getCommunityPosts(category, search) {
    const params = new URLSearchParams();
    if (category && category !== 'all') params.append('category', category);
    if (search) params.append('search', search);
    const actor = this._getCommunityActor();
    if (actor.author_email) params.append('user_email', actor.author_email);
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    return this.request(`/community/posts?${params.toString()}`, { method: 'GET' }, apiRoot);
  }

  static async createCommunityPost(postData) {
    const actor = this._getCommunityActor();
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    return this.request('/community/posts', {
      method: 'POST',
      body: JSON.stringify({
        ...postData,
        body: postData.body || postData.content,
        author_name: postData.author_name || actor.author_name,
        author_email: postData.author_email || actor.author_email,
        author_location: postData.author_location || actor.author_location
      })
    }, apiRoot);
  }

  static async togglePostLike(postId) {
    const actor = this._getCommunityActor();
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    return this.request(`/community/posts/${encodeURIComponent(postId)}/like`, {
      method: 'POST',
      body: JSON.stringify({ user_email: actor.author_email })
    }, apiRoot);
  }

  static async getPostComments(postId) {
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    return this.request(`/community/posts/${encodeURIComponent(postId)}/comments`, { method: 'GET' }, apiRoot);
  }

  static async addPostComment(postId, content) {
    const actor = this._getCommunityActor();
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    return this.request(`/community/posts/${encodeURIComponent(postId)}/comments`, {
      method: 'POST',
      body: JSON.stringify({
        body: content,
        content,
        author_name: actor.author_name,
        author_email: actor.author_email
      })
    }, apiRoot);
  }

  static async deleteCommunityPost(postId) {
    const actor = this._getCommunityActor();
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    return this.request(
      `/community/posts/${encodeURIComponent(postId)}?user_email=${encodeURIComponent(actor.author_email)}`,
      { method: 'DELETE' },
      apiRoot
    );
  }

  // --- Module 7: Hybrid Cloud + Local SQLite Authentication (/api/auth/...) ---
  static async registerUser(registrationData, remember = true) {
    const result = await this.authRequest('/register', {
      method: 'POST',
      body: JSON.stringify(registrationData)
    });
    if (result && result.access_token) {
      this.setSession(result.access_token, result.user, remember);
    }
    return result;
  }

  static async loginUser(email, password, remember = true) {
    const result = await this.authRequest('/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    if (result && result.access_token) {
      this.setSession(result.access_token, result.user, remember);
    }
    return result;
  }

  static async loginDemo(remember = true) {
    return this.loginGuest(remember);
  }

  static async loginGuest(remember = false) {
    try {
      const result = await this.authRequest('/guest', { method: 'POST', timeoutMs: 3000 });
      if (result && result.access_token) {
        this.setSession(result.access_token, result.user, remember);
        return result;
      }
    } catch (_) {
      // Allow 100% offline / local Guest entry even if FastAPI is offline
    }
    const offlineGuest = {
      access_token: 'guest-local-farm-session',
      token_type: 'bearer',
      auth_source: 'guest_offline',
      user: {
        id: 'guest-farmer-local',
        email: 'guest@geosense.local',
        full_name: 'Guest Farmer',
        region: 'Local Farm',
        role: 'farmer',
        is_guest: true
      }
    };
    this.setSession(offlineGuest.access_token, offlineGuest.user, remember);
    return offlineGuest;
  }

  static async loginWithGoogleToken(credential, remember = true, region = 'Punjab') {
    const result = await this.authRequest('/google', {
      method: 'POST',
      body: JSON.stringify({ credential, region })
    });
    if (result && result.access_token) {
      this.setSession(result.access_token, result.user, remember);
    }
    return result;
  }

  static async loginWithGoogleLocal({ email, full_name, region = 'Punjab', avatar_url = null }, remember = true) {
    const result = await this.authRequest('/google-local', {
      method: 'POST',
      body: JSON.stringify({ email, full_name, region, avatar_url })
    });
    if (result && result.access_token) {
      this.setSession(result.access_token, result.user, remember);
    }
    return result;
  }

  static async requestPasswordReset(email) {
    return this.authRequest('/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email })
    });
  }

  static async getProfile() {
    return this.authRequest('/me', {
      method: 'GET'
    });
  }

  static async syncProfile(profileData = {}) {
    return this.authRequest('/sync-profile', {
      method: 'POST',
      body: JSON.stringify(profileData)
    });
  }

  static async getFarmerProfile(userId) {
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    const qs = userId ? `?user_id=${encodeURIComponent(userId)}` : '';
    return this.request(`/profile/me${qs}`, { method: 'GET' }, apiRoot);
  }

  static async setupFarmerProfile(payload) {
    const apiRoot = API_CONFIG.BASE_URL.replace(/\/api\/v1\/?$/, '') + '/api';
    return this.request('/profile/setup', {
      method: 'POST',
      body: JSON.stringify(payload)
    }, apiRoot);
  }

  static getGoogleClientId() {
    return (window.GEOSENSE_GOOGLE_CLIENT_ID || API_CONFIG.GOOGLE_CLIENT_ID || '').trim();
  }

  static async getAuthConfig() {
    const defaultCid = this.getGoogleClientId();
    try {
      const remoteCfg = await this.authRequest('/config', { method: 'GET', timeoutMs: 2500 });
      const cid = (window.GEOSENSE_GOOGLE_CLIENT_ID || remoteCfg.google_client_id || defaultCid || '').trim();
      return {
        ...remoteCfg,
        google_client_id: cid,
        google_gsi_enabled: Boolean(cid)
      };
    } catch (err) {
      console.warn('Could not fetch auth config from backend, using local client defaults:', err);
      return {
        supabase_url: window.GEOSENSE_SUPABASE_URL || '',
        supabase_anon_key: window.GEOSENSE_SUPABASE_ANON_KEY || '',
        is_configured: false,
        supabase_reachable: false,
        google_client_id: defaultCid,
        google_gsi_enabled: Boolean(defaultCid)
      };
    }
  }

  /**
   * 2.5-second pre-flight reachability check against SUPABASE_URL to avoid DNS_PROBE_FINISHED_NXDOMAIN redirects.
   */
  static async isSupabaseReachable(supabaseUrl, timeoutMs = 2500) {
    const raw = (supabaseUrl || '').trim();
    if (!raw || !/^https?:\/\//i.test(raw) || /placeholder|your-project/i.test(raw)) {
      return false;
    }
    if (typeof fetch !== 'function') return false;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const target = `${raw.replace(/\/+$/, '')}/auth/v1/health`;
      await fetch(target, {
        method: 'GET',
        mode: 'no-cors',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined
      });
      return true;
    } catch (_) {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Initializes or returns the Supabase JS Client using safe public credentials.
   */
  static async getSupabaseClient() {
    if (window._supabaseInstance) {
      return window._supabaseInstance;
    }

    const cfg = await this.getAuthConfig();
    const supabaseUrl = window.GEOSENSE_SUPABASE_URL || cfg.supabase_url;
    const supabaseAnonKey = window.GEOSENSE_SUPABASE_ANON_KEY || cfg.supabase_anon_key;

    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Supabase project URL and anon key are not configured.');
    }

    // Load Supabase JS from CDN if not already loaded on window
    if (!window.supabase) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
        script.onload = resolve;
        script.onerror = () => reject(new Error('Failed to load Supabase JS library from CDN.'));
        document.head.appendChild(script);
      });
    }

    window._supabaseInstance = window.supabase.createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: window.localStorage
      }
    });

    return window._supabaseInstance;
  }

  /**
   * Asynchronously loads Google Identity Services (https://accounts.google.com/gsi/client).
   */
  static async loadGoogleIdentityScript(timeoutMs = 5000) {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      return window.google.accounts.id;
    }
    if (window._geosenseGsiLoadPromise) {
      return window._geosenseGsiLoadPromise;
    }

    window._geosenseGsiLoadPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
      let timer = null;
      const finishOk = () => {
        if (timer) clearTimeout(timer);
        if (window.google && window.google.accounts && window.google.accounts.id) {
          resolve(window.google.accounts.id);
        } else {
          window._geosenseGsiLoadPromise = null;
          reject(new Error('Google Identity Services initialized without google.accounts.id.'));
        }
      };
      const finishErr = (msg) => {
        if (timer) clearTimeout(timer);
        window._geosenseGsiLoadPromise = null;
        reject(new Error(msg));
      };

      timer = setTimeout(() => {
        // Wait briefly in case already loaded asynchronously just before timer
        if (window.google && window.google.accounts && window.google.accounts.id) {
          finishOk();
        } else {
          finishErr('Timed out loading accounts.google.com/gsi/client.');
        }
      }, timeoutMs);

      if (existing) {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          finishOk();
          return;
        }
        existing.addEventListener('load', finishOk, { once: true });
        existing.addEventListener('error', () => finishErr('Could not load accounts.google.com/gsi/client.'), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = finishOk;
      script.onerror = () => finishErr('Could not load accounts.google.com/gsi/client.');
      document.head.appendChild(script);
    });

    return window._geosenseGsiLoadPromise;
  }

  /**
   * Initializes Google Identity Services and optionally renders the official Google Sign-In button.
   * Registers handleGoogleCredentialResponse(response) -> POST /api/auth/google -> dashboard.html.
   */
  static async initGoogleIdentity(options = {}) {
    const clientId = (options.clientId || this.getGoogleClientId()).trim();
    if (!clientId) {
      options.onUnavailable?.('GOOGLE_CLIENT_ID is not configured.');
      return { ready: false };
    }

    try {
      const gsi = await this.loadGoogleIdentityScript(options.timeoutMs || 5000);
      const redirectUri = options.redirectTo || 'dashboard.html';

      const handleGoogleCredentialResponse = async (response) => {
        if (!response || !response.credential) {
          options.onError?.(new Error('Google did not return a credential token.'));
          return;
        }
        try {
          const remember =
            typeof options.getRemember === 'function'
              ? Boolean(options.getRemember())
              : options.remember !== false;
          const authRes = await this.loginWithGoogleToken(response.credential, remember);
          if (typeof options.onSuccess === 'function') {
            options.onSuccess(authRes);
          }
          if (options.redirectOnSuccess !== false) {
            window.location.replace(redirectUri);
          }
        } catch (err) {
          console.error('Google token verification failed:', err);
          options.onError?.(err);
        }
      };

      window.handleGoogleCredentialResponse = handleGoogleCredentialResponse;

      gsi.initialize({
        client_id: clientId,
        callback: handleGoogleCredentialResponse,
        auto_select: false,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: true
      });

      if (options.buttonContainer && typeof gsi.renderButton === 'function') {
        const rawW = options.buttonContainer.clientWidth || options.width || 360;
        const btnWidth = Math.min(Math.max(Math.floor(rawW), 220), 400);
        options.buttonContainer.innerHTML = '';
        gsi.renderButton(options.buttonContainer, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: options.buttonText || 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width: btnWidth
        });
      }

      options.onReady?.({ clientId, handleGoogleCredentialResponse });
      return { ready: true, clientId, handleGoogleCredentialResponse };
    } catch (err) {
      console.warn('Google Identity Services unavailable:', err?.message || err);
      options.onUnavailable?.(err?.message || 'Google Identity Services unavailable.');
      return { ready: false, error: err };
    }
  }

  /**
   * Direct Google Identity Services (GSI) popup/chooser sign-in.
   */
  static async signInWithGoogleGSI(clientId, options = {}) {
    await this.loadGoogleIdentityScript(options.timeoutMs || 5000);
    const redirectUri = options.redirectTo || 'dashboard.html';

    return await new Promise((resolve, reject) => {
      let settled = false;
      const callback = async (response) => {
        if (settled) return;
        settled = true;
        try {
          const remember =
            typeof options.getRemember === 'function'
              ? Boolean(options.getRemember())
              : options.remember !== false;
          const authRes = await this.loginWithGoogleToken(response.credential, remember);
          if (options.redirectOnSuccess !== false) {
            window.location.replace(redirectUri);
          }
          resolve({ mode: 'gsi', authRes });
        } catch (err) {
          reject(err);
        }
      };

      window.handleGoogleCredentialResponse = callback;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback,
        auto_select: false,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: true
      });

      if (options.buttonContainer && typeof window.google.accounts.id.renderButton === 'function') {
        const rawW = options.buttonContainer.clientWidth || options.width || 360;
        window.google.accounts.id.renderButton(options.buttonContainer, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: options.buttonText || 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width: Math.min(Math.max(Math.floor(rawW), 220), 400)
        });
      }

      window.google.accounts.id.prompt((notification) => {
        if (settled) return;
        const skipped = notification.isNotDisplayed() || notification.isSkippedMoment();
        if (skipped) {
          settled = true;
          if (options.buttonContainer) {
            options.onReady?.({ clientId, promptSuppressed: true });
            resolve({ mode: 'gsi_button', reason: 'prompt_suppressed' });
          } else if (typeof options.onLocalFallback === 'function') {
            options.onLocalFallback({ reason: 'gsi_dismissed' });
            resolve({ mode: 'local_modal', reason: 'gsi_dismissed' });
          } else {
            resolve({ mode: 'gsi_button', reason: 'gsi_dismissed' });
          }
        }
      });
    });
  }

  /**
   * Prioritizes configured GOOGLE_CLIENT_ID (official Google Identity Services popup)
   * over Supabase OAuth; falls back to Local Google modal only when offline/blocked.
   */
  static async signInWithGoogle(options = {}) {
    const cfg = await this.getAuthConfig();
    const googleClientId = (
      window.GEOSENSE_GOOGLE_CLIENT_ID ||
      cfg.google_client_id ||
      this.getGoogleClientId() ||
      ''
    ).trim();

    if (googleClientId) {
      try {
        return await this.signInWithGoogleGSI(googleClientId, options);
      } catch (gsiErr) {
        console.warn('Google Identity Services could not load; checking offline fallback:', gsiErr?.message || gsiErr);
        if (typeof options.onLocalFallback === 'function') {
          options.onLocalFallback({ reason: 'gsi_unreachable' });
        }
        return { mode: 'local_modal', reason: 'gsi_unreachable' };
      }
    }

    const sUrl = (window.GEOSENSE_SUPABASE_URL || cfg.supabase_url || '').trim();
    const sUrlValid = Boolean(sUrl && /^https?:\/\//i.test(sUrl) && !/placeholder|your-project/i.test(sUrl));
    const supaReachable = sUrlValid ? await this.isSupabaseReachable(sUrl, 2500) : false;

    if (sUrlValid && supaReachable) {
      try {
        const supabase = await this.getSupabaseClient();
        const redirectUri = options.redirectTo || `${window.location.origin}/dashboard.html`;
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: redirectUri,
            skipBrowserRedirect: true,
            queryParams: {
              access_type: 'offline',
              prompt: 'consent'
            }
          }
        });

        if (!error && data && data.url && /^https?:\/\//i.test(data.url)) {
          window.location.href = data.url;
          return { mode: 'supabase_redirect', url: data.url };
        }
        console.warn('Supabase Google OAuth unavailable, falling back locally:', error?.message || error);
      } catch (err) {
        console.warn('Supabase Google OAuth failed, falling back locally:', err?.message || err);
      }
    } else {
      console.info('Supabase URL unreachable or unconfigured — skipping Supabase redirect.');
    }

    if (typeof options.onLocalFallback === 'function') {
      options.onLocalFallback({ reason: supaReachable ? 'provider_disabled' : 'supabase_unreachable' });
    }
    return {
      mode: 'local_modal',
      reason: supaReachable ? 'provider_disabled' : 'supabase_unreachable'
    };
  }

  /**
   * Exchanges ?code= (PKCE) or #access_token= on /dashboard.html or /auth/callback.html,
   * persists user profile, syncs with backend, and cleans OAuth parameters from URL.
   */
  static async handleOAuthCallbackIfPresent() {
    const urlParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    const oauthErr = urlParams.get('error') || hashParams.get('error');
    const oauthErrDesc = urlParams.get('error_description') || hashParams.get('error_description');
    const code = urlParams.get('code');
    const hashToken = hashParams.get('access_token');

    if (oauthErr) {
      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch (_) {}
      return {
        handled: true,
        ok: false,
        error: oauthErrDesc || `Google sign-in returned: ${oauthErr}. You can sign in with Email/Password or Guest Mode.`
      };
    }

    if (!code && !hashToken) {
      return { handled: false, ok: true };
    }

    try {
      const cfg = await this.getAuthConfig();
      const sUrl = (window.GEOSENSE_SUPABASE_URL || cfg.supabase_url || '').trim();
      const reachable = await this.isSupabaseReachable(sUrl, 2500);
      if (!reachable) {
        try {
          window.history.replaceState({}, document.title, window.location.pathname);
        } catch (_) {}
        return {
          handled: true,
          ok: false,
          error: 'Cloud authentication server is currently unreachable. Please sign in with Google (Local Account), Email/Password, or Guest Mode.'
        };
      }

      const supabase = await this.getSupabaseClient();
      let session = null;

      if (code) {
        try {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (!error && data && data.session) session = data.session;
        } catch (ex) {
          console.warn('PKCE code exchange notice:', ex);
        }
      }

      if (!session) {
        const { data, error } = await supabase.auth.getSession();
        if (!error && data && data.session) session = data.session;
      }

      if (!session) {
        session = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('OAuth session timed out.')), 6000);
          const { data: { subscription } } = supabase.auth.onAuthStateChange((_evt, s) => {
            if (s && s.access_token) {
              clearTimeout(timer);
              subscription.unsubscribe();
              resolve(s);
            }
          });
        });
      }

      if (!session || !session.access_token) {
        throw new Error('Could not obtain Google authentication session.');
      }

      const user = session.user || {};
      const meta = user.user_metadata || {};
      const fullName = meta.full_name || meta.name || (user.email ? user.email.split('@')[0] : 'Farmer Member');
      const avatarUrl = meta.avatar_url || meta.picture || null;

      this.setSession(session.access_token, {
        id: user.id,
        email: user.email,
        full_name: fullName,
        avatar_url: avatarUrl,
        region: meta.region || 'Punjab',
        provider: 'google'
      }, true);

      try {
        await this.syncProfile({ full_name: fullName, avatar_url: avatarUrl });
      } catch (syncErr) {
        console.warn('OAuth profile sync notice:', syncErr);
      }

      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch (_) {}

      return { handled: true, ok: true, session };
    } catch (err) {
      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch (_) {}
      return {
        handled: true,
        ok: false,
        error: err.message || 'Google sign-in could not be completed. Use Email/Password or Guest Mode.'
      };
    }
  }
}

// Expose globally
window.GeosenseApi = ApiClient;
