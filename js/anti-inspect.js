/**
 * Geosense Client-Side Inspection Deterrence
 * Disables right-click context menu (outside editable inputs) and common DevTools/View-Source shortcuts.
 */
(function () {
  'use strict';

  document.addEventListener('contextmenu', function (e) {
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) {
      return;
    }
    e.preventDefault();
  });

  document.addEventListener('dragstart', function (e) {
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'img' || tag === 'a') {
      e.preventDefault();
    }
  });

  document.addEventListener('keydown', function (e) {
    const key = (e.key || '').toUpperCase();
    const ctrlOrMeta = e.ctrlKey || e.metaKey;

    // Block F12
    if (key === 'F12' || e.keyCode === 123) {
      e.preventDefault();
      return false;
    }

    // Block Ctrl/Cmd + Shift + I / J / C / K (DevTools / Console / Inspector)
    if (ctrlOrMeta && e.shiftKey && (key === 'I' || key === 'J' || key === 'C' || key === 'K')) {
      e.preventDefault();
      return false;
    }

    // Block Ctrl/Cmd + U (View Source) and Ctrl/Cmd + S (Save Page)
    if (ctrlOrMeta && !e.shiftKey && (key === 'U' || key === 'S')) {
      e.preventDefault();
      return false;
    }
  });
})();

