"""Run homr on rendered pages (merged), reporting wall time and peak memory.

Usage: python bench.py <pages_dir>
"""
import subprocess
import sys
import threading
import time
from pathlib import Path

import psutil

pages = sorted(Path(sys.argv[1]).glob("page*.png"))
homr = Path(sys.executable).with_name("homr.exe")
peak = 0


def watch(proc: psutil.Process) -> None:
    global peak
    while proc.is_running():
        try:
            family = [proc, *proc.children(recursive=True)]
            peak = max(peak, sum(p.memory_info().rss for p in family))
        except psutil.NoSuchProcess:
            pass
        time.sleep(0.25)


start = time.time()
child = subprocess.Popen([str(homr), *map(str, pages)])
threading.Thread(target=watch, args=(psutil.Process(child.pid),), daemon=True).start()
code = child.wait()
print(f"exit={code} pages={len(pages)} seconds={time.time() - start:.1f} peak_mb={peak / 1e6:.0f}")
