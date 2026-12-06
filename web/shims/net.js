"use strict";
const v4 = /^(\d{1,3}\.){3}\d{1,3}$/;
module.exports = { isIPv4: (s) => v4.test(String(s)), isIPv6: (s) => String(s).includes(":") && /^[0-9a-f:.]+$/i.test(String(s)), isIP: (s) => (v4.test(String(s)) ? 4 : String(s).includes(":") ? 6 : 0), createServer() { throw new Error("no servers on the web"); }, Socket: class {} };
