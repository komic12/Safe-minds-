const { createHash, randomBytes, randomInt } = require("node:crypto");

const INVITE_CHARACTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function createOpaqueToken() {
  return randomBytes(32).toString("base64url");
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function createInviteCode() {
  let code = "";
  for (let index = 0; index < 10; index++) {
    code += INVITE_CHARACTERS[randomInt(INVITE_CHARACTERS.length)];
  }
  return code;
}

module.exports = { createInviteCode, createOpaqueToken, hashToken };
