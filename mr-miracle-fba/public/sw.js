// Lets Android / Samsung / Zebra install the system as an app. Nothing is cached: every request goes to the server,
// so the app always shows live data and the latest version.
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", function () { /* network only */ });
