// Storage for a parsed CC98 route. Do not enumerate or use bare keys on the
// shared gateway: they can belong to another application on the same origin.
(function (root) {
  function open(route, storage) {
    if (!route || !storage) return null;
    switch (route.transport) {
      case "direct":
      case "proxy-host":
      case "local":
        return (key) => storage.getItem(key);
      case "proxy-path": {
        // ZJU WEngine /wengine-vpn/js/main.js maps "__vpn_" + original hostname
        // to {uuid: N}, then addresses that tenant's keys as "__" + N + "_" + key.
        try {
          const uuid = JSON.parse(storage.getItem("__vpn_www.cc98.org") || "null")?.uuid;
          if (!/^[1-9]\d*$/.test(String(uuid)) || !Number.isSafeInteger(Number(uuid))) return null;
          return (key) => storage.getItem("__" + uuid + "_" + key);
        } catch {
          return null;
        }
      }
      default:
        return null;
    }
  }
  const api = { open };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.CC98RebornForumStorage = api;
})(globalThis);
