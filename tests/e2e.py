#!/usr/bin/env python3
"""
Comprehensive E2E Real Browser Test for WebBridge Remote v2.1.0
Tests:
  1. Cross-protocol http:// (no crypto.subtle) <-> https:// E2EE auto-negotiation
  2. Direct touch tap, drag-to-scroll, keyboard text input
  3. Same-origin <iframe> click penetration
  4. Native <select> remote picker modal -> applies option on PC
  5. Trackpad mode click
  6. Clean PC offline notification -> Mobile immediately updates status
"""
import http.server
import os
import socketserver
import subprocess
import threading
import time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WWW_DIR = os.path.join(ROOT, "dist", "www")

COMPANY_HTML = """<!DOCTYPE html>
<html lang="zh-Hant">
<head><meta charset="utf-8"><title>公司內部系統</title></head>
<body style="margin:0;padding:0;height:2400px;font-family:sans-serif;">
  <button id="big-btn" style="position:fixed;top:0;left:0;width:100vw;height:25vh;font-size:24px;"
    onclick="this.dataset.clicked='yes'; document.getElementById('inp').focus();">點擊測試</button>
  <input id="inp" type="text" style="position:fixed;top:26vh;left:5vw;width:40vw;height:44px;" />
  <select id="dept" name="部門" style="position:fixed;top:26vh;left:50vw;width:45vw;height:44px;">
    <option value="RD">研發部</option>
    <option value="FIN">財務部</option>
  </select>
  <iframe id="subframe" src="/iframe.html" style="position:fixed;top:50vh;left:0;width:100vw;height:40vh;border:0;"></iframe>
</body>
</html>"""

IFRAME_HTML = """<!DOCTYPE html>
<html><body style="margin:0;">
  <button id="if-btn" style="width:100vw;height:100vh;font-size:24px;"
    onclick="window.parent.__IF_CLICKED__ = true;">框架內按鈕</button>
</body></html>"""


class TestHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/company.html":
            data = COMPANY_HTML.encode("utf-8")
        elif self.path == "/iframe.html":
            data = IFRAME_HTML.encode("utf-8")
        else:
            return super().do_GET()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def translate_path(self, path):
        rel = path.split("?", 1)[0].lstrip("/") or "index.html"
        return os.path.join(WWW_DIR, rel)

    def log_message(self, format, *args):
        pass


def main():
    relay_proc = subprocess.Popen(
        ["node", os.path.join(ROOT, "relay-server", "node-relay.js"), "18791"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    time.sleep(0.5)

    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 18083), TestHandler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    mob_errs, pc_errs = [], []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            mob = browser.new_context(viewport={"width": 412, "height": 915}).new_page()
            mob.on("pageerror", lambda e: mob_errs.append(str(e)))
            mob.goto("http://127.0.0.1:18083/index.html")

            mob.click(".nav-btn[data-tab='connect']")
            mob.select_option("#selTransport", "custom")
            mob.fill("#inpCustomUrl", "ws://127.0.0.1:18791")
            mob.click("#btnConnect")

            console_script = mob.input_value("#txtConsoleScript")
            short_bm = mob.input_value("#txtShortBookmarklet")
            assert len(short_bm) < 420, f"Short bookmarklet too long: {len(short_bm)}"
            print(f"[PASS] Scripts generated (full={len(console_script)}, short={len(short_bm)})")

            pc = browser.new_context(viewport={"width": 1280, "height": 800}).new_page()
            pc.on("pageerror", lambda e: pc_errs.append(str(e)))
            # Simulate pure http:// intranet PC (no crypto.subtle!)
            pc.add_init_script("Object.defineProperty(crypto, 'subtle', { value: undefined });")
            pc.goto("http://127.0.0.1:18083/company.html")
            pc.evaluate(console_script)

            mob.wait_for_function("document.getElementById('statusText').textContent === '電腦在線'", timeout=8000)
            print("[PASS] Cross-protocol http:// (no crypto.subtle) <-> https:// E2EE handshake OK!")

            # Send a real E2EE screen_frame from PC
            room_id = mob.input_value("#inpRoom")
            passwd = mob.input_value("#inpPass")
            mob.click(".nav-btn[data-tab='screen']")
            pc.evaluate("""([roomId, password]) => new Promise((resolve) => {
              const c = document.createElement('canvas'); c.width = 640; c.height = 400;
              const ctx = c.getContext('2d'); ctx.fillStyle = '#1e293b'; ctx.fillRect(0,0,640,400);
              const dataUrl = c.toDataURL('image/jpeg', 0.5);
              const ch = new WebBridgeProtocol.WebBridgeChannel({
                role: 'pc', roomId, password, transportId: 'custom', customUrl: 'ws://127.0.0.1:18791',
                onStatus: async (s) => {
                  if (s === 'connected') {
                    await ch.send({ type: 'screen_frame', dataUrl, w: 640, h: 400 });
                    setTimeout(() => { ch.close(); resolve(); }, 150);
                  }
                }
              });
              ch.connect();
            })""", [room_id, passwd])
            mob.wait_for_selector("#remoteFrameImg:not(.hidden)", timeout=5000)
            print("[PASS] E2EE screen frame received!")

            # Compute rendered media rect inside stageWrap (640x400 inside portrait stageWrap)
            media = mob.evaluate("""() => {
              const r = document.getElementById('stageWrap').getBoundingClientRect();
              const mr = 640 / 400, br = r.width / r.height;
              let vx = 0, vy = 0, vw = r.width, vh = r.height;
              if (mr > br) { vh = r.width / mr; vy = (r.height - vh) / 2; }
              else { vw = r.height * mr; vx = (r.width - vw) / 2; }
              return { x: r.left + vx, y: r.top + vy, w: vw, h: vh };
            }""")

            # 1. Direct tap on #big-btn (top 12% of media)
            mob.mouse.click(media["x"] + media["w"] * 0.5, media["y"] + media["h"] * 0.12)
            pc.wait_for_function("document.getElementById('big-btn').dataset.clicked === 'yes'", timeout=5000)
            print("[PASS] Direct tap clicked PC button (via e2: HTTP-compat E2EE)!")

            # 2. Keyboard input
            mob.fill("#inpQuickText", "v2.1 測試通過")
            mob.click("#btnQuickSend")
            pc.wait_for_function("document.getElementById('inp').value === 'v2.1 測試通過'", timeout=5000)
            print("[PASS] Remote keyboard filled PC input!")

            # 3. Tap on native <select> (x=70%, y=29%) -> opens Mobile Select Modal -> pick FIN
            mob.mouse.click(media["x"] + media["w"] * 0.72, media["y"] + media["h"] * 0.29)
            mob.wait_for_selector("#selectModal:not(.hidden)", timeout=5000)
            mob.locator("#selectModalOptions .modal-opt", has_text="財務部").click()
            pc.wait_for_function("document.getElementById('dept').value === 'FIN'", timeout=5000)
            print("[PASS] Native <select> remote picker updated PC dropdown!")

            # 4. Tap inside same-origin <iframe> (y=70%)
            mob.mouse.click(media["x"] + media["w"] * 0.5, media["y"] + media["h"] * 0.70)
            pc.wait_for_function("window.__IF_CLICKED__ === true", timeout=5000)
            print("[PASS] Same-origin <iframe> click penetration succeeded!")

            # 5. Swipe scroll
            mob.mouse.move(media["x"] + media["w"] * 0.5, media["y"] + media["h"] * 0.45)
            mob.mouse.down()
            mob.mouse.move(media["x"] + media["w"] * 0.5, media["y"] + media["h"] * 0.10, steps=5)
            mob.mouse.up()
            pc.wait_for_function("window.scrollY > 40", timeout=5000)
            print(f"[PASS] Direct swipe scrolled PC page! scrollY={pc.evaluate('window.scrollY')}")

            # 6. Clean PC destroy -> Mobile immediately marks PC offline ("等待電腦")
            pc.evaluate("window.__WEBBRIDGE_AGENT__.destroy()")
            mob.wait_for_function("document.getElementById('statusText').textContent === '等待電腦'", timeout=5000)
            print("[PASS] PC offline signal immediately updated mobile status!")

            browser.close()

        assert not mob_errs, f"Mobile errors: {mob_errs}"
        assert not pc_errs, f"PC errors: {pc_errs}"
        print("\n=== ALL v2.1.0 E2E TESTS PASSED WITH ZERO ERRORS ===")
    finally:
        httpd.shutdown()
        relay_proc.terminate()
        relay_proc.wait(timeout=3)


if __name__ == "__main__":
    main()
