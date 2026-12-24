import LocalAuthentication
import UIKit

/// Notices every touch, so the app knows when it has been left alone
final class CounterWindow: UIWindow {
    static var lastTouch = Date()
    override func sendEvent(_ event: UIEvent) {
        Self.lastTouch = Date()
        super.sendEvent(event)
    }
}

/// Covers the whole app until Face ID, Touch ID or the device's passcode opens it. The bill underneath stays as it was.
final class AppLock {
    static let shared = AppLock()
    private let key = "lockMinutes"
    private weak var scene: UIWindowScene?
    private var cover: UIWindow?
    private var timer: Timer?
    private var asking = false
    private(set) var locked = false

    var minutes: Int { UserDefaults.standard.integer(forKey: key) }

    var kind: String {
        let c = LAContext()
        _ = c.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        switch c.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        default: return "your passcode"
        }
    }

    func start(_ scene: UIWindowScene) {
        self.scene = scene
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.check() }
        if minutes > 0 { lock() }
    }

    private var idleTooLong: Bool { minutes > 0 && Date().timeIntervalSince(CounterWindow.lastTouch) >= Double(minutes) * 60 }

    private func check() { if !locked, idleTooLong, UIApplication.shared.applicationState == .active { lock() } }

    /// leaving the app hides it from the app switcher; coming back locks it only if it was away long enough
    func leaving() { if minutes > 0, !locked, !asking { show(button: false) } }
    func returned() {
        guard minutes > 0, !asking else { return }
        if locked { ask() } else if idleTooLong { lock() } else { hide() }
    }

    private func lock() {
        locked = true
        show(button: true)
        // Face ID only answers an app that is fully open. While it is still opening, returned() asks a moment later
        if UIApplication.shared.applicationState == .active { ask() }
    }

    private func show(button: Bool) {
        guard let scene else { return }
        let w = cover ?? UIWindow(windowScene: scene)
        w.windowLevel = .alert + 1
        w.rootViewController = CoverViewController(button: button ? { [weak self] in self?.ask() } : nil)
        w.isHidden = false
        cover = w
    }

    private func hide() { locked = false; cover?.isHidden = true; cover = nil }

    @objc private func ask() {
        guard locked, !asking else { return }
        check(reason: "Open Archive Coffee") { [weak self] ok in
            if ok { CounterWindow.lastTouch = Date(); self?.hide() }
        }
    }

    private func check(reason: String, done: @escaping (Bool) -> Void) {
        asking = true
        LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, error in
            DispatchQueue.main.async {
                #if DEBUG
                try? "\(reason): \(ok) \(error.map { "\($0)" } ?? "")".write(to: FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("lock.txt"), atomically: true, encoding: .utf8)
                #endif
                done(ok)
                // the system sheet closing also counts as "coming back": let that pass first
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.asking = false }
            }
        }
    }

    /// Changing the setting needs the same proof as unlocking, so nobody can simply switch it off
    func set(_ minutes: Int, done: @escaping ([String: Any]) -> Void) {
        guard [0, 1, 5, 15].contains(minutes) else { return done(["error": "bad"]) }
        guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return done(["error": "none"]) }
        check(reason: minutes == 0 ? "Turn off app lock" : "Turn on app lock") { ok in
            if ok { UserDefaults.standard.set(minutes, forKey: self.key); CounterWindow.lastTouch = Date() }
            done(ok ? self.state : ["error": "no"])
        }
    }

    var state: [String: Any] { ["minutes": minutes, "kind": kind] }
}

private final class CoverViewController: UIViewController {
    private let unlock: (() -> Void)?
    init(button: (() -> Void)?) { unlock = button; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { nil }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let logo = UIImageView(image: UIImage(named: "LaunchLogo"))
        logo.contentMode = .scaleAspectFit
        logo.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(logo)
        NSLayoutConstraint.activate([logo.centerXAnchor.constraint(equalTo: view.centerXAnchor), logo.centerYAnchor.constraint(equalTo: view.centerYAnchor), logo.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -64)])
        guard let unlock else { return }
        var c = UIButton.Configuration.filled()
        c.title = "Unlock"
        c.baseBackgroundColor = .white
        c.baseForegroundColor = .black
        c.contentInsets = .init(top: 16, leading: 40, bottom: 16, trailing: 40)
        let b = UIButton(configuration: c, primaryAction: UIAction { _ in unlock() })
        b.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(b)
        NSLayoutConstraint.activate([b.centerXAnchor.constraint(equalTo: view.centerXAnchor), b.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -48)])
    }
}
