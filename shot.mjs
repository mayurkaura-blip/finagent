import puppeteer from "puppeteer-core";

const CHROME = "/root/.cache/puppeteer/chrome/linux-149.0.7827.22/chrome-linux64/chrome";
const BASE = "http://localhost:5173";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

  // 1) Landing / Turnstile gate
  await page.goto(BASE, { waitUntil: "networkidle2", timeout: 30000 });
  await sleep(2500);
  await page.screenshot({ path: "/tmp/01-gate.png" });
  console.log("captured gate");

  // 2) Bypass gate (test env) and load the cockpit
  await page.evaluate(() => localStorage.setItem("finagent_ok", "1"));
  await page.reload({ waitUntil: "networkidle2", timeout: 30000 });
  await sleep(2000);

  // pick GOLD from the intro quick-buttons
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "GOLD");
    if (btn) { btn.click(); return true; }
    return false;
  });
  console.log("clicked GOLD:", clicked);
  await sleep(4000); // wait for analysis fetch

  // send a chat message
  const ta = await page.$("textarea");
  if (ta) {
    await ta.type("Should I buy gold now? What's the short-term setup?");
    await sleep(300);
    await page.keyboard.press("Enter");
    await sleep(4500); // wait for streamed fallback
  }
  await page.screenshot({ path: "/tmp/02-cockpit.png" });
  console.log("captured cockpit");

  // 3) crypto view — BTC
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll("button")];
    const watch = btns.find((b) => b.textContent.includes("Watchlist") && !b.textContent.includes("In"));
    if (watch) watch.click();
  });
  await sleep(1500);
  await page.screenshot({ path: "/tmp/03-after-watch.png" });
  console.log("done");
} catch (e) {
  console.error("ERR", e.message);
} finally {
  await browser.close();
}
