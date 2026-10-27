using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using Windows.Foundation;
using Windows.UI.Notifications;
using Windows.UI.Notifications.Management;
using Windows.ApplicationModel;

// 用系统内置 csc.exe（C# 5 语法）编译，零外部依赖。
// 通过 UserNotificationListener 读取系统通知中心的所有 Toast，
// 以 JSONL 输出到 stdout，由 Electron 主进程解析。
// --send-test 模式：通过 PowerShell 的 AUMID 投一条测试 Toast 走完整链路。
//
// 注意：不能用 System.Runtime.WindowsRuntime 的 AsTask 扩展
// （它依赖 SDK 的聚合 Windows.winmd，本机未装 SDK），
// 这里手写 Completed 事件 + TaskCompletionSource 的等待包装。
internal static class NotificationListener
{
    // 无包身份的 Win32 进程直接订阅 NotificationChanged 会报 0x80070490（找不到元素），
    // 根因是进程 AUMID 未在通知平台注册。标准做法：在开始菜单创建带
    // System.AppUserModel.ID 属性的快捷方式，让平台发现并注册该 AUMID。
    [DllImport("shell32.dll", PreserveSig = false)]
    private static extern void SetCurrentProcessExplicitAppUserModelID(
        [MarshalAs(UnmanagedType.LPWStr)] string appUserModelId);

    private const string PROCESS_AUMID = "LM.GlassNotify.Listener";
    private const string SHORTCUT_NAME = "GlassNotify Listener.lnk";

    private static StreamWriter _stdout;
    private static readonly object _gate = new object();
    private static readonly HashSet<uint> _seen = new HashSet<uint>();
    private static UserNotificationListener _listener;
    private static bool _firstRead = true;
    private static int _startTick = Environment.TickCount;

    private static int Main(string[] args)
    {
        try
        {
            return Run(args);
        }
        catch (Exception ex)
        {
            try
            {
                if (_stdout != null)
                {
                    lock (_stdout)
                    {
                        _stdout.WriteLine("{\"error\":" + JsonStr("crashed:" + ex) + "}");
                    }
                }
                else
                {
                    Console.Error.WriteLine("crashed: " + ex);
                }
            }
            catch (Exception)
            {
            }
            return 5;
        }
    }

    private static int Run(string[] args)
    {
        // 无论何种模式，先确保进程 AUMID 已注册（开始菜单快捷方式），
        // 这样 --send-test 用自有 AUMID 也能成功
        SetCurrentProcessExplicitAppUserModelID(PROCESS_AUMID);
        TryRegisterAumidShortcut();

        if (args.Length > 0 && args[0] == "--send-test")
        {
            SendTestToast(args);
            return 0;
        }

        // 标题监视模式：微信/企业微信不发系统通知，但主窗口标题带未读数
        // （如"微信(3)"），轮询标题变化即可捕获新消息信号
        if (args.Length > 0 && args[0] == "--watch-titles")
        {
            _stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            _stdout.AutoFlush = true;
            WatchTitles();
            return 0;
        }

        // 企微弹窗监视模式：WeWorkNewTipsWindow 显示时 dump 其 UIA 结构
        // （诊断用：先采样真实弹窗结构，再写内容提取）
        if (args.Length > 0 && args[0] == "--watch-wecom")
        {
            _stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            _stdout.AutoFlush = true;
            WatchWeComTips();
            return 0;
        }

        _stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        _stdout.AutoFlush = true;

        // 诊断模式：读一次通知中心，打印全部通知后退出
        if (args.Length > 0 && args[0] == "--dump")
        {
            _listener = UserNotificationListener.Current;
            Task<UserNotificationListenerAccessStatus> accessTask =
                WaitForAsync(_listener.RequestAccessAsync());
            accessTask.Wait(15000);
            if (!accessTask.IsCompleted || accessTask.Result != UserNotificationListenerAccessStatus.Allowed)
            {
                EmitError("dump: access not allowed");
                return 2;
            }
            System.Diagnostics.Stopwatch sw = System.Diagnostics.Stopwatch.StartNew();
            Task<IReadOnlyList<UserNotification>> read = ReadAllAsync();
            read.Wait(60000);
            sw.Stop();
            EmitDebug("read-ms=" + sw.ElapsedMilliseconds + " count=" + read.Result.Count);
            sw.Restart();
            foreach (UserNotification n in read.Result)
            {
                EmitNotification(n);
            }
            sw.Stop();
            EmitDebug("extract-ms=" + sw.ElapsedMilliseconds);
            return 0;
        }

        try
        {
            _listener = UserNotificationListener.Current;
            Task<UserNotificationListenerAccessStatus> accessTask =
                WaitForAsync(_listener.RequestAccessAsync());
            accessTask.Wait(15000);
            if (!accessTask.IsCompleted)
            {
                EmitError("access-timeout:用户未响应授权弹窗");
                return 2;
            }
            if (accessTask.Result != UserNotificationListenerAccessStatus.Allowed)
            {
                EmitError("access-denied:" + accessTask.Result);
                return 2;
            }
        }
        catch (Exception ex)
        {
            EmitError("init-failed:" + ex.Message);
            return 3;
        }

        // 初次读取只标记已见，不回放历史通知；完成后发 ready 信号。
        // 注意：首次 GetNotificationsAsync 可能需要 10 秒以上，必须等它完成
        // 之后事件订阅才能成功（否则 0x80070490 找不到元素）。
        try
        {
            Task first = ReadNotificationsAsync();
            first.Wait(60000);
        }
        catch (Exception)
        {
            // 首读失败不致命，后续会再读
        }
        lock (_stdout)
        {
            _stdout.WriteLine("{\"ready\":true}");
        }

        // 事件驱动；订阅前先在本进程创建一次 toast notifier，
        // 建立 WpnService 的应用连接（订阅失败则降级为 2 秒轮询）
        bool eventDriven = false;
        try
        {
            ToastNotificationManager.CreateToastNotifier(PROCESS_AUMID);
        }
        catch (Exception)
        {
            // notifier 创建失败不阻断
        }
        try
        {
            _listener.NotificationChanged += OnNotificationChanged;
            eventDriven = true;
        }
        catch (Exception ex)
        {
            lock (_stdout)
            {
                _stdout.WriteLine("{\"warn\":" + JsonStr("event-subscribe-failed:" + ex.Message) + "}");
            }
        }

        if (eventDriven)
        {
            // 阻塞主线程；通知事件在 WinRT 线程池线程上触发
            while (true)
            {
                Thread.Sleep(Timeout.Infinite);
            }
        }
        else
        {
            while (true)
            {
                Thread.Sleep(2000);
                try
                {
                    ReadNotificationsAsync().Wait(5000);
                }
                catch (Exception ex)
                {
                    lock (_stdout)
                    {
                        _stdout.WriteLine("{\"error\":" + JsonStr("poll-failed:" + ex.Message) + "}");
                    }
                }
            }
        }
    }

    private static void OnNotificationChanged(
        UserNotificationListener sender,
        UserNotificationChangedEventArgs args)
    {
        // 事件在后台线程触发，异步重读并 diff
        ReadNotificationsAsync().ContinueWith(delegate(Task t)
        {
            if (t.IsFaulted && t.Exception != null)
            {
                EmitError("read-failed:" + t.Exception.GetBaseException().Message);
            }
        });
    }

    private static async Task<IReadOnlyList<UserNotification>> ReadAllAsync()
    {
        return await WaitForAsync(_listener.GetNotificationsAsync(NotificationKinds.Toast));
    }

    private static async Task ReadNotificationsAsync()
    {
        IReadOnlyList<UserNotification> notifs =
            await WaitForAsync(_listener.GetNotificationsAsync(NotificationKinds.Toast));
        lock (_gate)
        {
            HashSet<uint> current = new HashSet<uint>();
            foreach (UserNotification n in notifs)
            {
                current.Add(n.Id);
                if (_seen.Contains(n.Id))
                {
                    continue;
                }
                _seen.Add(n.Id);
                if (_firstRead)
                {
                    continue;
                }
                EmitNotification(n);
            }
            // 清理已从通知中心消失的 id
            _seen.RemoveWhere(delegate(uint id) { return !current.Contains(id); });
            _firstRead = false;
            EmitDebug("read total=" + notifs.Count + " seen=" + _seen.Count + " first=" + _firstRead);
        }
    }

    private static void EmitDebug(string message)
    {
        long ms = Environment.TickCount;
        lock (_stdout)
        {
            _stdout.WriteLine("{\"debug\":" + JsonStr("t+" + (ms - _startTick) + "ms " + message) + "}");
        }
    }

    private static void EmitNotification(UserNotification n)
    {
        string appName = "";
        string appId = "";
        try
        {
            AppInfo appInfo = n.AppInfo;
            if (appInfo != null)
            {
                if (appInfo.DisplayInfo != null)
                {
                    appName = appInfo.DisplayInfo.DisplayName ?? "";
                }
                appId = appInfo.Id ?? "";
            }
        }
        catch (Exception)
        {
            // 个别通知的 AppInfo 可能不可用
        }

        // 新版通知 API：Notification.Visual.Bindings[0].GetTextElements()
        // 文本元素顺序与 toast 模板一致：第一个是标题，第二个是正文
        string title = "";
        string body = "";
        try
        {
            var binding = n.Notification.Visual.Bindings[0];
            var texts = binding.GetTextElements();
            if (texts.Count > 0)
            {
                title = texts[0].Text ?? "";
            }
            if (texts.Count > 1)
            {
                body = texts[1].Text ?? "";
            }
            if (title.Length == 0)
            {
                title = body;
                body = "";
            }
        }
        catch (Exception)
        {
            // 内容解析失败时仍投递空文本
        }

        string time = DateTime.Now.ToString("yyyy-MM-dd'T'HH:mm:ss");
        StringBuilder sb = new StringBuilder(128);
        sb.Append("{\"id\":").Append(n.Id.ToString());
        sb.Append(",\"app\":").Append(JsonStr(appName));
        sb.Append(",\"appId\":").Append(JsonStr(appId));
        sb.Append(",\"title\":").Append(JsonStr(title));
        sb.Append(",\"body\":").Append(JsonStr(body));
        sb.Append(",\"time\":\"").Append(time).Append("\"}");
        lock (_stdout)
        {
            _stdout.WriteLine(sb.ToString());
        }
    }

    private static void SendTestToast(string[] args)
    {
        // --send-test [aumid]：默认用自有 AUMID；SuppressPopup 让 toast 静默进入
        // 通知中心（不弹系统横幅、无声音），由 GlassNotify 的玻璃弹窗展示
        string aumid = args.Length > 1 ? args[1] : PROCESS_AUMID;
        try
        {
            SetCurrentProcessExplicitAppUserModelID(aumid);
            var xml = ToastNotificationManager.GetTemplateContent(ToastTemplateType.ToastText02);
            var texts = xml.GetElementsByTagName("text");
            texts[0].AppendChild(xml.CreateTextNode("GlassNotify 测试通知"));
            texts[1].AppendChild(
                xml.CreateTextNode("液态玻璃链路自检 " + DateTime.Now.ToString("HH:mm:ss")));
            ToastNotification toast = new ToastNotification(xml);
            toast.SuppressPopup = true;
            ToastNotificationManager.CreateToastNotifier(aumid).Show(toast);
            return;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("send-test failed for " + aumid + ": " + ex.Message);
            Environment.Exit(4);
        }
    }

    private static Task<T> WaitForAsync<T>(IAsyncOperation<T> op)
    {
        TaskCompletionSource<T> tcs = new TaskCompletionSource<T>();
        op.Completed = new AsyncOperationCompletedHandler<T>(
            delegate(IAsyncOperation<T> sender, AsyncStatus status)
            {
                try
                {
                    if (status == AsyncStatus.Completed)
                    {
                        tcs.TrySetResult(sender.GetResults());
                    }
                    else
                    {
                        tcs.TrySetException(
                            new InvalidOperationException("async status: " + status));
                    }
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
            });
        return tcs.Task;
    }

    private static void EmitError(string message)
    {
        try
        {
            lock (_stdout)
            {
                _stdout.WriteLine("{\"error\":" + JsonStr(message) + "}");
            }
        }
        catch (Exception)
        {
            Console.Error.WriteLine(message);
        }
    }

    private static string JsonStr(string s)
    {
        if (s == null)
        {
            return "\"\"";
        }
        StringBuilder sb = new StringBuilder(s.Length + 8);
        sb.Append('"');
        foreach (char c in s)
        {
            if (c == '"' || c == '\\')
            {
                sb.Append('\\').Append(c);
            }
            else if (c == '\n')
            {
                sb.Append("\\n");
            }
            else if (c == '\r')
            {
                sb.Append("\\r");
            }
            else if (c == '\t')
            {
                sb.Append("\\t");
            }
            else if (c < ' ')
            {
                sb.Append(' ');
            }
            else
            {
                sb.Append(c);
            }
        }
        sb.Append('"');
        return sb.ToString();
    }

    // ---------- 标题监视（微信/企业微信无系统通知，靠窗口标题未读数） ----------

    private static void WatchTitles()
    {
        // 应用 → 上次未读数
        Dictionary<string, int> lastCounts = new Dictionary<string, int>();
        while (true)
        {
            Thread.Sleep(1000);
            try
            {
                Dictionary<string, int> current = ScanWindowTitles();
                foreach (KeyValuePair<string, int> kv in current)
                {
                    int last = 0;
                    lastCounts.TryGetValue(kv.Key, out last);
                    if (kv.Value > last)
                    {
                        string time = DateTime.Now.ToString("yyyy-MM-dd'T'HH:mm:ss");
                        lock (_stdout)
                        {
                            _stdout.WriteLine("{\"app\":" + JsonStr(kv.Key)
                                + ",\"unread\":" + kv.Value.ToString()
                                + ",\"time\":\"" + time + "\"}");
                        }
                    }
                    lastCounts[kv.Key] = kv.Value;
                }
                // 应用退出后清除基线，重新启动时重新计
                List<string> gone = new List<string>();
                foreach (string k in new List<string>(lastCounts.Keys))
                {
                    if (!current.ContainsKey(k)) gone.Add(k);
                }
                foreach (string k in gone) lastCounts.Remove(k);
            }
            catch (Exception)
            {
                // 单轮失败继续
            }
        }
    }

    private static Dictionary<string, int> ScanWindowTitles()
    {
        Dictionary<string, int> result = new Dictionary<string, int>();
        List<string> titles = new List<string>();
        EnumWindowsProc cb = delegate(IntPtr hWnd, IntPtr lParam)
        {
            StringBuilder sb = new StringBuilder(256);
            if (GetWindowText(hWnd, sb, 256) > 0)
            {
                titles.Add(sb.ToString());
            }
            return true;
        };
        EnumWindows(cb, IntPtr.Zero);
        foreach (string title in titles)
        {
            string app = null;
            if (title.StartsWith("微信") || title.StartsWith("WeChat") || title.StartsWith("Weixin"))
            {
                app = "微信";
            }
            else if (title.StartsWith("企业微信") || title.StartsWith("WeCom")
                || title.StartsWith("WXWork"))
            {
                app = "企业微信";
            }
            if (app == null)
            {
                continue;
            }
            int count = ParseUnreadCount(title);
            int existing;
            if (result.TryGetValue(app, out existing) && existing > count)
            {
                continue;
            }
            result[app] = count;
        }
        return result;
    }

    private static int ParseUnreadCount(string title)
    {
        Match m = Regex.Match(title, @"[（(]\s*(\d+)\s*[)）]\s*$");
        if (m.Success)
        {
            return int.Parse(m.Groups[1].Value);
        }
        return 0;
    }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int nMaxCount);

    // ---------- 企微消息弹窗监视（WeWorkNewTipsWindow + UIA dump） ----------

    private static void WatchWeComTips()
    {
        HashSet<IntPtr> dumped = new HashSet<IntPtr>();
        while (true)
        {
            Thread.Sleep(300);
            try
            {
                List<IntPtr> tips = new List<IntPtr>();
                EnumWindowsProc cb = delegate(IntPtr h, IntPtr lp)
                {
                    StringBuilder c = new StringBuilder(256);
                    GetClassName(h, c, 256);
                    if (c.ToString().IndexOf("Tips", StringComparison.OrdinalIgnoreCase) >= 0
                        && IsWindowVisible(h))
                    {
                        tips.Add(h);
                    }
                    return true;
                };
                EnumWindows(cb, IntPtr.Zero);
                bool newShown = false;
                foreach (IntPtr h in tips)
                {
                    if (dumped.Contains(h))
                    {
                        continue;
                    }
                    dumped.Add(h);
                    DumpTipsWindow(h, false);
                    newShown = true;
                }
                if (newShown)
                {
                    // 弹窗通常驻留数秒，1 秒后再 dump 一次捕捉内容更新
                    Thread.Sleep(1000);
                    foreach (IntPtr h in new List<IntPtr>(tips))
                    {
                        if (IsWindow(h))
                        {
                            DumpTipsWindow(h, true);
                        }
                    }
                }
                dumped.RemoveWhere(delegate(IntPtr h) { return !IsWindow(h); });
            }
            catch (Exception)
            {
                // 单轮失败继续
            }
        }
    }

    private static void DumpTipsWindow(IntPtr h, bool isUpdate)
    {
        try
        {
            StringBuilder t = new StringBuilder(256);
            GetWindowText(h, t, 256);
            StringBuilder c = new StringBuilder(256);
            GetClassName(h, c, 256);
            RECT r;
            GetWindowRect(h, out r);
            EmitLine("{\"tips\":" + (isUpdate ? "\"update\"" : "\"show\"")
                + ",\"class\":" + JsonStr(c.ToString())
                + ",\"title\":" + JsonStr(t.ToString())
                + ",\"rect\":[" + r.Left + "," + r.Top + "," + r.Right + "," + r.Bottom + "]"
                + ",\"time\":\"" + DateTime.Now.ToString("HH:mm:ss.fff") + "\"}");

            // Win32 子窗口文本
            List<string> childLines = new List<string>();
            EnumChildWindowsProc childCb = delegate(IntPtr ch, IntPtr lp)
            {
                StringBuilder cc = new StringBuilder(256);
                GetClassName(ch, cc, 256);
                StringBuilder ct = new StringBuilder(512);
                GetWindowText(ch, ct, 512);
                childLines.Add(cc.ToString() + " :: " + ct.ToString());
                return true;
            };
            EnumChildWindows(h, childCb, IntPtr.Zero);
            foreach (string line in childLines)
            {
                EmitLine("{\"child\":" + JsonStr(line) + "}");
            }

            // UIA 树
            try
            {
                DumpUiaTree(System.Windows.Automation.AutomationElement.FromHandle(h), 0);
            }
            catch (Exception ex)
            {
                EmitLine("{\"uia-error\":" + JsonStr(ex.Message) + "}");
            }
            EmitLine("{\"tips\":\"end\"}");
        }
        catch (Exception)
        {
            // dump 失败不影响监视
        }
    }

    private static void DumpUiaTree(System.Windows.Automation.AutomationElement el, int depth)
    {
        if (el == null || depth > 6)
        {
            return;
        }
        string name = "";
        string type = "";
        string id = "";
        string cls = "";
        try { name = el.Current.Name ?? ""; } catch (Exception) { }
        try { type = el.Current.ControlType == null ? "" : el.Current.ControlType.ProgrammaticName; } catch (Exception) { }
        try { id = el.Current.AutomationId ?? ""; } catch (Exception) { }
        try { cls = el.Current.ClassName ?? ""; } catch (Exception) { }
        if (name.Length > 0 || id.Length > 0 || cls.Length > 0)
        {
            EmitLine("{\"uia\":" + depth
                + ",\"type\":" + JsonStr(type)
                + ",\"name\":" + JsonStr(name)
                + ",\"id\":" + JsonStr(id)
                + ",\"class\":" + JsonStr(cls) + "}");
        }
        System.Windows.Automation.AutomationElementCollection children =
            el.FindAll(System.Windows.Automation.TreeScope.Children,
                System.Windows.Automation.Condition.TrueCondition);
        foreach (System.Windows.Automation.AutomationElement child in children)
        {
            DumpUiaTree(child, depth + 1);
        }
    }

    private static void EmitLine(string json)
    {
        lock (_stdout)
        {
            _stdout.WriteLine(json);
        }
    }

    private delegate bool EnumChildWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr h, EnumChildWindowsProc cb, IntPtr lp);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr h);

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr h);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr h, out RECT r);

    // ---------- AUMID 快捷方式注册（开始菜单 .lnk + System.AppUserModel.ID） ----------

    private static void TryRegisterAumidShortcut()
    {
        try
        {
            string exePath = System.Reflection.Assembly.GetExecutingAssembly().Location;
            string shortcutDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "Microsoft", "Windows", "Start Menu", "Programs");
            string shortcutPath = Path.Combine(shortcutDir, SHORTCUT_NAME);
            Directory.CreateDirectory(shortcutDir);

            IShellLinkW link = (IShellLinkW)new ShellLinkCoClass();
            link.SetPath(exePath);
            link.SetDescription("GlassNotify notification listener");
            IPropertyStore store = (IPropertyStore)link;
            PROPERTYKEY key = new PROPERTYKEY();
            key.fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE4D436");
            key.pid = 5; // PKEY_AppUserModel_ID
            PROPVARIANT value = new PROPVARIANT();
            value.vt = 31; // VT_LPWSTR
            value.pointerValue = Marshal.StringToCoTaskMemUni(PROCESS_AUMID);
            try
            {
                store.SetValue(ref key, ref value);
            }
            finally
            {
                Marshal.FreeCoTaskMem(value.pointerValue);
            }
            store.Commit();
            IPersistFile persist = (IPersistFile)link;
            persist.Save(shortcutPath, false);
            Marshal.ReleaseComObject(link);
        }
        catch (Exception)
        {
            // 注册失败不阻断监听：事件订阅会降级为轮询
        }
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLinkCoClass { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown),
        Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch,
            IntPtr pfd, uint fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
        void GetHotkey(out ushort pwHotkey);
        void SetHotkey(ushort wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath,
            int cch, out int piIcon);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
        void Resolve(IntPtr hwnd, uint fFlags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown),
        Guid("0000010B-0000-0000-C000-000000000046")]
    private interface IPersistFile
    {
        void GetClassID(out Guid pClassID);
        void IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
        void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, bool fRemember);
        void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
        void GetCurFile([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder ppszFileName);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown),
        Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    private interface IPropertyStore
    {
        void GetCount(out uint cProps);
        void GetAt(uint iProp, out PROPERTYKEY pkey);
        void GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        void SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        void Commit();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROPERTYKEY
    {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pointerValue;
    }
}
