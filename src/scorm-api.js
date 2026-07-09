/*
 * scorm-api.js — SCORM 1.2 runtime helper (the shared seam with the packager).
 *
 * Exposes a single `SCORM` global. Deliberately permissive, matching the
 * "shown = seen" completion policy: a page counts the moment it is displayed.
 *
 * If no LMS API is found (e.g. opened directly from disk for testing), every
 * method degrades to a safe no-op so the course still runs standalone.
 */
(function (global) {
  'use strict';

  var api = null;          // the discovered LMS API object
  var initialized = false; // LMSInitialize succeeded
  var totalPages = 0;      // set by init(total)
  var seen = {};           // page index -> true

  // Walk up the frame tree looking for the LMS-injected `API` object.
  function findAPI(win) {
    var tries = 0;
    while (win && win.API == null && win.parent != null && win.parent !== win && tries < 500) {
      tries += 1;
      win = win.parent;
    }
    return (win && win.API) || null;
  }

  function locateAPI() {
    var found = findAPI(global);
    if (!found && global.opener) {
      found = findAPI(global.opener);
    }
    return found;
  }

  function get(key) {
    return api ? api.LMSGetValue(key) : '';
  }
  function set(key, value) {
    if (api) { api.LMSSetValue(key, String(value)); }
  }
  function commit() {
    if (api) { api.LMSCommit(''); }
  }

  var SCORM = {
    // Locate the LMS and initialize the session. `total` is the page count
    // used to decide completion. Returns true if an LMS was found.
    init: function (total) {
      totalPages = total || 0;
      api = locateAPI();
      if (api) {
        api.LMSInitialize('');
        initialized = true;
        var status = get('cmi.core.lesson_status');
        if (!status || status === 'not attempted' || status === 'unknown') {
          set('cmi.core.lesson_status', 'incomplete');
        }
        commit();
      }
      return initialized;
    },

    available: function () { return !!api; },

    // Resume bookmark: which page the learner was last on.
    setLocation: function (index) {
      set('cmi.core.lesson_location', index);
      commit();
    },
    getLocation: function () {
      var value = get('cmi.core.lesson_location');
      var n = parseInt(value, 10);
      return isNaN(n) ? 0 : n;
    },

    pages: {
      // Mark a page as shown. First time a page is marked may trigger
      // completion once every page has been seen.
      mark: function (index) {
        if (seen[index]) { return; }
        seen[index] = true;
        SCORM._persist();
        if (totalPages > 0 && SCORM.pages.count() >= totalPages) {
          SCORM.setComplete();
        }
      },
      count: function () { return Object.keys(seen).length; },
      has: function (index) { return !!seen[index]; }
    },

    // Restore the set of seen pages from a prior session's suspend_data.
    restorePages: function () {
      var raw = get('cmi.suspend_data');
      if (!raw) { return; }
      try {
        var data = JSON.parse(raw);
        if (data && Array.isArray(data.seen)) {
          data.seen.forEach(function (i) { seen[i] = true; });
        }
      } catch (e) {
        // Corrupt or foreign suspend_data — start fresh rather than throw.
      }
    },

    _persist: function () {
      var arr = Object.keys(seen).map(function (k) { return parseInt(k, 10); });
      set('cmi.suspend_data', JSON.stringify({ seen: arr }));
      commit();
    },

    setComplete: function () {
      set('cmi.core.lesson_status', 'completed');
      commit();
    },

    // Close the session cleanly. Safe to call more than once.
    finish: function () {
      if (api && initialized) {
        commit();
        api.LMSFinish('');
        initialized = false;
      }
    }
  };

  global.SCORM = SCORM;
})(window);
