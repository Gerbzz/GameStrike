// Migrate obsolete legacy style preferences cleanly on load.
(function () {
  "use strict";
  try {
    if (window.localStorage.getItem("gamestrike-style") !== "collection-orange") {
      window.localStorage.setItem("gamestrike-style", "collection-orange");
    }
  } catch (_) { /* Optional storage may be unavailable. */ }
})();
