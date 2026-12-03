"""
用法：
    python serve_tex.py                 # 自动找贴图目录，8000 端口
    python serve_tex.py 8123            # 指定端口
    python serve_tex.py 8000 D:\\ambientCG   # 手动指定贴图目录

自动查找顺序：
    1) 本脚本同级的 ambientCG/
    2) 上一级的 ambientCG/
    3) D:\\声 · 画\\ambientCG
    4) 当前工作目录的 ambientCG/

打开的地址会在启动时打印出来，并按 O 键（或启动后 1 秒）自动打开浏览器。
"""

import http.server
import os
import socket
import socketserver
import sys
import threading
import urllib.parse
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
# 入口：优先新版 Three.js 版，回退到 SDF 版
ENTRY = next((f for f in ("arch-three.html", "arch-webgl.html")
              if os.path.isfile(os.path.join(HERE, f))), "arch-webgl.html")
NEED = "Concrete031_2K-PNG_Color.png"

MIME_EXTRA = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".hdr": "application/octet-stream",
    ".js": "text/javascript",
    ".css": "text/css",
    ".glsl": "text/plain",
}


def find_tex_dir(explicit=None):
    """返回 (贴图目录, 说明)；找不到返回 (None, 原因)"""
    cands = []
    if explicit:
        cands.append(("命令行参数", explicit))
    cands += [
        ("本目录 ambientCG", os.path.join(HERE, "ambientCG")),
        ("上级 ambientCG", os.path.join(os.path.dirname(HERE), "ambientCG")),
        ("D:\\声 · 画\\ambientCG", os.path.join("D:\\", "声 · 画", "ambientCG")),
        ("当前目录 ambientCG", os.path.join(os.getcwd(), "ambientCG")),
        ("本目录 tex", os.path.join(HERE, "tex")),
    ]
    for name, path in cands:
        if path and os.path.isdir(path) and os.path.isfile(os.path.join(path, NEED)):
            return path, name
    return None, "以上位置都没找到 %s" % NEED


class Handler(http.server.SimpleHTTPRequestHandler):
    tex_dir = None

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=HERE, **kw)

    def translate_path(self, path):
        p = urllib.parse.unquote(urllib.parse.urlparse(path).path)
        if p.startswith("/tex/"):
            rest = p[5:].replace("..", "").lstrip("/\\")
            if not Handler.tex_dir:
                return os.path.join(HERE, "__no_textures__")
            return os.path.join(Handler.tex_dir, rest)
        if p in ("", "/"):
            return os.path.join(HERE, ENTRY)
        p = p.lstrip("/").replace("..", "")
        return os.path.join(HERE, p)

    def guess_type(self, path):
        ext = os.path.splitext(str(path))[1].lower()
        if ext in MIME_EXTRA:
            return MIME_EXTRA[ext]
        return super().guess_type(path)

    def end_headers(self):
        # 贴图允许被 canvas 采样（跨域隔离），并且不缓存，改完刷新就生效
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def log_message(self, fmt, *args):
        # 只报 4xx / 5xx，避免控制台被 200 刷屏
        if args and str(args[1]).startswith(("4", "5")):
            sys.stderr.write("  [%s] %s\n" % (args[1], args[0]))


class DualStackServer(socketserver.ThreadingTCPServer):
    """同时监听 IPv6(::) 与 IPv4。
    Windows 上 localhost 常先解析成 ::1，只绑 127.0.0.1 会导致「拒绝连接」。"""
    address_family = socket.AF_INET6
    daemon_threads = True

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except OSError:
            pass
        super().server_bind()


def make_server(port):
    """优先双栈；系统不支持 IPv6 时退回 IPv4 全网卡。"""
    socketserver.TCPServer.allow_reuse_address = True
    try:
        return DualStackServer(("::", port), Handler), True
    except OSError:
        return socketserver.ThreadingTCPServer(("0.0.0.0", port), Handler), False


def open_server(start):
    for port in range(start, start + 30):
        try:
            srv, dual = make_server(port)
            return srv, port, dual
        except OSError:
            continue
    raise SystemExit("找不到可用端口，换个起始端口试试")


def main():
    args = [a for a in sys.argv[1:]]
    no_open = "--no-open" in args
    args = [a for a in args if a != "--no-open"]
    want = int(args[0]) if args and args[0].isdigit() else 8000
    explicit = args[1] if len(args) > 1 else None

    srv, port, dual = open_server(want)
    Handler.tex_dir, why = find_tex_dir(explicit)
    url = "http://127.0.0.1:%d/" % port
    url2 = "http://localhost:%d/" % port

    print("=" * 66)
    print("  声 · 画  ·  本地预览")
    print("-" * 66)
    print("  网页目录 : %s" % HERE)
    if Handler.tex_dir:
        n = len([f for f in os.listdir(Handler.tex_dir)
                 if f.lower().endswith((".png", ".jpg"))])
        print("  贴图目录 : %s" % Handler.tex_dir)
        print("            （来源：%s，%d 张图）" % (why, n))
    else:
        print("  [警告] 没找到 ambientCG 贴图：%s" % why)
        print("         页面还能打开，但会用纯色材质代替贴图。")
        print("         把本脚本放到解压后的「声 · 画」文件夹里再运行即可。")

    if not os.path.isfile(os.path.join(HERE, ENTRY)):
        print("  [警告] 同目录下没找到 %s" % ENTRY)

    print("-" * 66)
    print("  监听     : %s" % ("IPv6+IPv4 双栈" if dual else "仅 IPv4"))
    print("  入口文件 : %s" % ENTRY)
    print("  打开地址 : %s   ← 推荐" % url)
    print("             %s" % url2)
    if ENTRY != "arch-three.html":
        print("  (若想打开新版：%sarch-three.html )" % url)
    print("  贴图测试 : %stex/%s" % (url, NEED))
    print("  退出     : Ctrl+C")
    print("=" * 66)

    if not no_open:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n  已停止")
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
