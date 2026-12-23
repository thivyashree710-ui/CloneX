export default async function run(page) {
  await page.setViewportSize({ width: 600, height: 600 });
  await page.locator("#i").screenshot({ path: "/home/cosai/duplicate-finder/desktop-win/build/icon.png", omitBackground: true });
  return "ok";
}
