const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { after } = require("node:test");
const { createTestContext, stopTestMongo } = require("./support");

after(stopTestMongo);

test("HTML pages have clean URLs and legacy URLs permanently redirect", async t => {
  const context = await createTestContext();
  t.after(() => context.close());

  const siteDirectory = path.join(__dirname, "..", "site");
  const pageFiles = fs.readdirSync(siteDirectory)
    .filter(file => file.endsWith(".html"));

  for (const file of pageFiles) {
    const pageName = file.slice(0, -".html".length);
    const cleanPath = pageName === "index" ? "/" : `/${pageName}`;
    const cleanPage = await context.request.get(cleanPath);
    assert.equal(cleanPage.status, 200, `${cleanPath} should load directly`);
    assert.match(cleanPage.headers["content-type"], /text\/html/);
    const source = fs.readFileSync(path.join(siteDirectory, file));
    if (source.length) {
      assert.match(cleanPage.text, /<!doctype html>/i, `${cleanPath} should return HTML`);
    } else {
      assert.equal(cleanPage.text, "");
    }

    const legacyPage = await context.request
      .get(`/${file}?source=legacy`)
      .redirects(0);
    assert.equal(legacyPage.status, 301, `/${file} should redirect`);
    assert.equal(
      legacyPage.headers.location,
      `${cleanPath}?source=legacy`
    );
  }

  const indexAlias = await context.request.get("/index?source=alias").redirects(0);
  assert.equal(indexAlias.status, 301);
  assert.equal(indexAlias.headers.location, "/?source=alias");

  const trailingSlash = await context.request
    .get("/about/?source=slash")
    .redirects(0);
  assert.equal(trailingSlash.status, 301);
  assert.equal(trailingSlash.headers.location, "/about?source=slash");

  const css = await context.request.get("/css/design-system.css");
  assert.equal(css.status, 200);
  assert.match(css.headers["content-type"], /text\/css/);
  const script = await context.request.get("/js/api.js");
  assert.equal(script.status, 200);
  assert.match(script.headers["content-type"], /javascript/);
  const image = await context.request.get("/assets/community-friends.jpg");
  assert.equal(image.status, 200);
  assert.match(image.headers["content-type"], /image\/jpeg/);
});
