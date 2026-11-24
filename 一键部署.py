# coding: utf-8
# 一键部署：本地服务 + Cloudflare 公网隧道（零成本）
# 用法：python 一键部署.py   （或 右键"用 Python 打开"）
import os, re, sys, time, subprocess

# Windows 控制台编码修复
if os.name == 'nt':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    os.environ['PYTHONIOENCODING'] = 'utf-8'

ROOT = os.path.dirname(os.path.abspath(__file__))
os.chdir(ROOT)

NODE = 'node'

def kill_port(port=8790):
    """杀掉监听 8790 的进程"""
    try:
        out = subprocess.check_output(['netstat', '-ano'], text=True)
        for line in out.splitlines():
            if f':{port} ' in line and 'LISTENING' in line:
                pid = line.split()[-1]
                subprocess.run(['taskkill', '/F', '/PID', pid], capture_output=True)
                print(f'  已清理旧服务 PID {pid}')
    except Exception:
        pass

def kill_cloudflared():
    out = subprocess.run(['tasklist'], capture_output=True, text=True).stdout
    for m in re.finditer(r'cloudflared\.exe\s+(\d+)', out):
        pid = m.group(1)
        subprocess.run(['taskkill', '/F', '/PID', pid], capture_output=True)
        print(f'  已清理旧隧道 PID {pid}')

def wait_server(port=8790, timeout=20):
    for _ in range(timeout):
        try:
            import socket
            s = socket.socket(); s.settimeout(1)
            s.connect(('127.0.0.1', port))
            s.close()
            return True
        except OSError:
            time.sleep(1)
    return False

def wait_tunnel(logfile, timeout=60):
    for _ in range(timeout):
        if os.path.exists(logfile):
            txt = open(logfile, encoding='utf-8', errors='ignore').read()
            m = re.search(r'https://[a-z0-9-]+\.trycloudflare\.com', txt)
            if m:
                return m.group(0)
        time.sleep(2)
    return None

def main():
    print('=' * 50)
    print('  听力音频网站 · 一键部署（零成本）')
    print('=' * 50)

    print('[1/3] 清理旧进程…')
    kill_port()
    kill_cloudflared()
    for f in ('tunnel-addr.txt',):
        p = os.path.join(ROOT, f)
        if os.path.exists(p):
            os.remove(p)

    print('[2/3] 启动音频服务 node src/server.js …')
    log_dir = os.path.join(ROOT, 'logs')
    os.makedirs(log_dir, exist_ok=True)
    srv_log = open(os.path.join(log_dir, 'server.log'), 'wb')
    srv = subprocess.Popen([NODE, 'src/server.js'], stdout=srv_log, stderr=subprocess.STDOUT,
                           creationflags=subprocess.CREATE_NEW_CONSOLE if os.name == 'nt' else 0)
    if not wait_server():
        print('  [X] 服务未就绪，请查看 logs/server.log')
        return 1
    print('  [OK] 服务已就绪')

    print('[3/3] 启动 Cloudflare 隧道 …')
    tnl_log = open(os.path.join(log_dir, 'tunnel.log'), 'wb')
    tnl = subprocess.Popen(['cloudflared.exe', 'tunnel', '--url', 'http://127.0.0.1:8790', '--no-autoupdate'],
                            stdout=tnl_log, stderr=subprocess.STDOUT,
                            creationflags=subprocess.CREATE_NEW_CONSOLE if os.name == 'nt' else 0)
    url = wait_tunnel(os.path.join(log_dir, 'tunnel.log'))
    if not url:
        print('  [X] 隧道未就绪，请查看 logs/tunnel.log')
        return 1
    print('  [OK] 隧道已就绪')

    # 保存地址文件
    with open(os.path.join(ROOT, 'tunnel-addr.txt'), 'w', encoding='utf-8') as f:
        f.write(url + '\n')

    print()
    print('=' * 50)
    print('  🌐 公网地址：')
    print()
    print('   ' + url)
    print()
    print('  本地地址：http://127.0.0.1:8790')
    print('  把这个 https 链接发给任何人，即可远程使用。')
    print()
    print('  ⚠ 保持电脑开机且本程序（两个后台窗口）不要关闭，')
    print('     链接才有效。关机/断网后重新运行本脚本即可换新链接。')
    print('=' * 50)
    print()
    input('按 Enter 关闭本窗口（服务与隧道继续在后台运行）…')
    return 0

if __name__ == '__main__':
    sys.exit(main())
