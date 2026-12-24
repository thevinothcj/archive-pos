import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: session.role)
        c.delegateClass = SceneDelegate.self
        return c
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        #if DEBUG
        if let m = ProcessInfo.processInfo.environment["ARCHIVE_LOCK"] { UserDefaults.standard.set(Int(m) ?? 0, forKey: "lockMinutes") }
        #endif
        let w = CounterWindow(windowScene: scene)
        w.rootViewController = CounterViewController()
        w.makeKeyAndVisible()
        window = w
        // the counter iPad stays awake while the app is open
        UIApplication.shared.isIdleTimerDisabled = UIDevice.current.userInterfaceIdiom == .pad
        AppLock.shared.start(scene)
    }
    func sceneWillResignActive(_ scene: UIScene) { AppLock.shared.leaving() }
    func sceneDidBecomeActive(_ scene: UIScene) { AppLock.shared.returned() }
}

/// The live archive. POS, with what a web page cannot do on its own: printing, saving files and opening the delivery apps.
final class CounterViewController: UIViewController {
    private let home = URL(string: "https://archive-pos.vercel.app/")!
    private var web: WKWebView!
    private let offline = UIStackView()
    private var file: URL?

    override func loadView() {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .default()
        c.limitsNavigationsToAppBoundDomains = true // also lets the page open without internet
        c.allowsInlineMediaPlayback = true
        // window.print() does nothing inside an app, so hand it to the iPad's own printing
        c.userContentController.addUserScript(WKUserScript(
            source: "window.print=()=>window.webkit.messageHandlers.archivePrint.postMessage(document.title);window.ARCHIVE_APP=true;window.ARCHIVE_NATIVE=2;",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        c.userContentController.add(Weak(self), name: "archivePrint")
        c.userContentController.addScriptMessageHandler(Bridge(host: home.host ?? ""), contentWorld: .page, name: "archive")
        #if DEBUG
        SelfTest.prepare(c.userContentController)
        #endif
        web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = .white
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        view = web
        buildOffline()
        load()
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    private func load() {
        offline.isHidden = true
        web.load(URLRequest(url: home, timeoutInterval: 20))
    }

    private func buildOffline() {
        let title = UILabel(), text = UILabel()
        title.text = "No connection"
        title.font = .preferredFont(forTextStyle: .title1)
        title.textColor = .black
        text.text = "Check the internet on this device, then try again."
        text.font = .preferredFont(forTextStyle: .body)
        text.textColor = .darkGray
        text.numberOfLines = 0
        text.textAlignment = .center
        var b = UIButton.Configuration.filled()
        b.title = "Try again"
        b.baseBackgroundColor = .black
        b.baseForegroundColor = .white
        b.contentInsets = .init(top: 16, leading: 34, bottom: 16, trailing: 34)
        let retry = UIButton(configuration: b, primaryAction: UIAction { [weak self] _ in self?.load() })
        for v in [title, text, retry] { offline.addArrangedSubview(v) }
        offline.axis = .vertical
        offline.alignment = .center
        offline.spacing = 16
        offline.isHidden = true
        offline.translatesAutoresizingMaskIntoConstraints = false
        web.addSubview(offline)
        NSLayoutConstraint.activate([
            offline.centerXAnchor.constraint(equalTo: web.centerXAnchor),
            offline.centerYAnchor.constraint(equalTo: web.centerYAnchor),
            offline.widthAnchor.constraint(lessThanOrEqualTo: web.widthAnchor, constant: -48)
        ])
    }

    private func failed(_ error: Error) {
        let e = error as NSError
        // a cancelled load, or one that became a download, is not a lost connection
        if e.code == NSURLErrorCancelled || e.domain == "WebKitErrorDomain" { return }
        offline.isHidden = false
    }

    fileprivate func printPage(_ name: String) {
        let p = UIPrintInteractionController.shared, info = UIPrintInfo(dictionary: nil)
        info.jobName = name
        info.outputType = .grayscale
        p.printInfo = info
        p.printFormatter = web.viewPrintFormatter()
        let box = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        if UIDevice.current.userInterfaceIdiom == .pad { p.present(from: box, in: view, animated: true) } else { p.present(animated: true) }
    }
}

extension CounterViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { return decisionHandler(.download) }
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if action.targetFrame?.isMainFrame == true, url.scheme == "https", url.host != home.host {
            UIApplication.shared.open(url)
            return decisionHandler(.cancel)
        }
        if ["mailto", "tel"].contains(url.scheme) { UIApplication.shared.open(url); return decisionHandler(.cancel) }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { offline.isHidden = true }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
}

extension CounterViewController: WKUIDelegate {
    /// "Swiggy orders" and "Zomato orders" open in Safari
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
        return nil
    }
}

extension CounterViewController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        file = dir.appendingPathComponent((suggestedFilename as NSString).lastPathComponent)
        completionHandler(file)
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let file else { return }
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        present(share, animated: true)
    }
}

/// the web view keeps its message handler alive, so it must not hold the screen itself
private final class Weak: NSObject, WKScriptMessageHandler {
    weak var target: CounterViewController?
    init(_ target: CounterViewController) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        target?.printPage(message.body as? String ?? "archive.")
    }
}

/// What the page can ask the app to do, and get an answer for. Only the POS itself may ask.
private final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    private let host: String
    init(host: String) { self.host = host }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == host, let m = message.body as? [String: Any], let what = m["do"] as? String else { return replyHandler(nil, "refused") }
        switch what {
        case "send":
            let data = Data(base64Encoded: m["data"] as? String ?? "") ?? Data()
            let seconds: (String, Double) -> Double = { min(((m[$0] as? NSNumber)?.doubleValue ?? $1) / 1000, 120) }
            Printer.send(host: m["host"] as? String ?? "", data: data, expect: (m["expect"] as? NSNumber)?.intValue ?? 0, wait: seconds("wait", 3000), connect: seconds("connect", 5000)) { replyHandler($0, nil) }
        case "find": Printer.find { replyHandler(["found": $0], nil) }
        case "lock.get": replyHandler(AppLock.shared.state, nil)
        case "lock.set": AppLock.shared.set((m["minutes"] as? NSNumber)?.intValue ?? -1) { replyHandler($0, nil) }
        default: replyHandler(nil, "unknown")
        }
    }
}

#if DEBUG
/// Used only by the automatic check on GitHub: sends a few bytes to a pretend printer on the same Mac and logs the answer
private enum SelfTest {
    static func prepare(_ c: WKUserContentController) {
        guard ProcessInfo.processInfo.environment["ARCHIVE_TEST"] != nil else { return }
        c.add(Log(), name: "archiveTest")
        c.addUserScript(WKUserScript(source: """
        (async()=>{ const a=window.webkit.messageHandlers.archive, out={}; const t=async(k,m)=>{ try{ out[k]=await a.postMessage(m); }catch(e){ out[k]='refused: '+e.message; } };
          await t('print',{do:'send',host:'127.0.0.1',data:btoa('HELLO PRINTER'),expect:1,wait:3000}); await t('internet',{do:'send',host:'8.8.8.8',data:btoa('x'),expect:0});
          await t('find',{do:'find'}); await t('lock',{do:'lock.get'}); await t('other',{do:'nonsense'}); window.webkit.messageHandlers.archiveTest.postMessage(JSON.stringify(out)); })();
        """, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    }
    final class Log: NSObject, WKScriptMessageHandler {
        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            try? "\(message.body)".write(to: FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("selftest.txt"), atomically: true, encoding: .utf8)
        }
    }
}
#endif
