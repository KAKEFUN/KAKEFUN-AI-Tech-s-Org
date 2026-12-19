/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "2b8d44d027d1b92dda85a440e6c563ef"
  }, {
    "url": "pwa-512x512.png",
    "revision": "df43e8cea20ecfa2fea7bbca04dc844c"
  }, {
    "url": "pwa-192x192.png",
    "revision": "e2307d2728e0ab9686eed408a5df3f94"
  }, {
    "url": "index.html",
    "revision": "138fc5b6932d0c68511a86e89a4219d4"
  }, {
    "url": "icon.svg",
    "revision": "b96967ff8c230ee25cd4e1eeddfb5e91"
  }, {
    "url": "favicon.ico",
    "revision": "001ef087254b91edb74a63023af19e6b"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "8e58cb9714c4ae948589040317d992fe"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/index-aosxUZMq.css",
    "revision": null
  }, {
    "url": "assets/index-B4j9Z4U1.js",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261219-221258_e0702792.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "8e58cb9714c4ae948589040317d992fe"
  }, {
    "url": "icon.svg",
    "revision": "b96967ff8c230ee25cd4e1eeddfb5e91"
  }, {
    "url": "pwa-192x192.png",
    "revision": "e2307d2728e0ab9686eed408a5df3f94"
  }, {
    "url": "pwa-512x512.png",
    "revision": "df43e8cea20ecfa2fea7bbca04dc844c"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "2b8d44d027d1b92dda85a440e6c563ef"
  }, {
    "url": "manifest.webmanifest",
    "revision": "146d1e6d3ce05a1cd34c50606883e49d"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 12,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 12,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
