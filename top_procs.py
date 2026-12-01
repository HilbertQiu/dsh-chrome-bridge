
import ctypes, ctypes.util, time, os

lib = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)

PROC_ALL_PIDS = 1
PROC_PIDTASKINFO = 4
MAXPIDS = 8192

class TaskInfo(ctypes.Structure):
    _fields_ = [
        ("pti_virtual_size", ctypes.c_uint64),
        ("pti_resident_size", ctypes.c_uint64),
        ("pti_total_user", ctypes.c_uint64),
        ("pti_total_system", ctypes.c_uint64),
        ("pti_threads_user", ctypes.c_uint64),
        ("pti_threads_system", ctypes.c_uint64),
        ("pti_policy", ctypes.c_int32),
        ("pti_faults", ctypes.c_int32),
        ("pti_pageins", ctypes.c_int32),
        ("pti_cow_faults", ctypes.c_int32),
        ("pti_messages_sent", ctypes.c_int32),
        ("pti_messages_received", ctypes.c_int32),
        ("pti_syscalls_mach", ctypes.c_int32),
        ("pti_syscalls_unix", ctypes.c_int32),
        ("pti_csw", ctypes.c_int32),
        ("pti_threadnum", ctypes.c_int32),
        ("pti_numrunning", ctypes.c_int32),
        ("pti_priority", ctypes.c_int32),
    ]

buf = (ctypes.c_int * MAXPIDS)()
n = lib.proc_listpids(PROC_ALL_PIDS, 0, ctypes.byref(buf), ctypes.sizeof(buf))
count = n // ctypes.sizeof(ctypes.c_int)
pids = [buf[i] for i in range(count) if buf[i] > 0]

namebuf = ctypes.create_string_buffer(256)

def snapshot():
    rows = []
    ti = TaskInfo()
    for p in pids:
        r = lib.proc_pidinfo(p, PROC_PIDTASKINFO, 0, ctypes.byref(ti), ctypes.sizeof(ti))
        if r != ctypes.sizeof(ti):
            continue
        lib.proc_name(p, namebuf, 256)
        nm = namebuf.value.decode("utf-8", "ignore")
        rows.append((p, nm, ti.pti_resident_size, ti.pti_total_user + ti.pti_total_system, ti.pti_threadnum))
    return rows

a = snapshot()
time.sleep(1.0)
b = {r[0]: r for r in snapshot()}

mem = sorted(a, key=lambda r: -r[2])[:12]
print("=== TOP MEMORY (RSS) ===")
for p, nm, rss, cpu, th in mem:
    print("%-28s pid=%-6d %7.1f MB  threads=%d" % (nm[:28], p, rss / 1048576.0, th))

print()
print("=== TOP CPU (1s delta, % of one core) ===")
cpu_rows = []
for p, nm, rss, cpu, th in a:
    if p in b:
        d = b[p][3] - cpu
        if d > 0:
            cpu_rows.append((nm, p, d / 1e9 * 100.0, rss / 1048576.0))
cpu_rows.sort(key=lambda x: -x[2])
for nm, p, pct, rss in cpu_rows[:12]:
    print("%-28s pid=%-6d %6.1f%%  %6.1f MB" % (nm[:28], p, pct, rss))

total_rss = sum(r[2] for r in a) / 1048576.0
print()
print("总 RSS: %.1f MB / 进程数 %d" % (total_rss, len(a)))
chrome = [r for r in a if "Chrome" in r[1] or "chrome" in r[1]]
print("Chrome 系合计: %.1f MB / %d 个进程" % (sum(r[2] for r in chrome) / 1048576.0, len(chrome)))
