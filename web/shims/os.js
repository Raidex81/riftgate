"use strict";
module.exports = {
    platform: () => "web", type: () => "Web", release: () => "", arch: () => "web", hostname: () => "browser",
    homedir: () => "/home", tmpdir: () => "/tmp", EOL: "\n", endianness: () => "LE",
    cpus: () => Array.from({ length: navigator.hardwareConcurrency || 4 }, () => ({ model: "", speed: 0, times: {} })),
    totalmem: () => (navigator.deviceMemory || 8) * 1024 ** 3, freemem: () => 0, uptime: () => performance.now() / 1000,
    networkInterfaces: () => ({}), userInfo: () => ({ username: "user", homedir: "/home", shell: null, uid: -1, gid: -1 }), loadavg: () => [0, 0, 0],
    version: () => navigator.userAgent, machine: () => "web", constants: { signals: {} }
};
