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
        let w = UIWindow(windowScene: scene)
        w.rootViewController = CounterViewController()
        w.makeKeyAndVisible()
        window = w
        // the counter iPad stays awake while the app is open
        UIApplication.shared.isIdleTimerDisabled = UIDevice.current.userInterfaceIdiom == .pad
    }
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
            source: "window.print=()=>window.webkit.messageHandlers.archivePrint.postMessage(document.title);window.ARCHIVE_APP=true;",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        c.userContentController.add(Weak(self), name: "archivePrint")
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
