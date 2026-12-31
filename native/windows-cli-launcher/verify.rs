// Windows process boundary check. The fixture doubles as both child executables.
use std::env;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::path::Path;
use std::process::{exit, Command, Stdio};

fn main() {
    let exe = env::current_exe().unwrap();
    if env::var_os("CLI_PROBE").is_some() {
        let args: Vec<_> = env::args().skip(1).collect();
        let mut body = String::new();
        io::stdin().read_to_string(&mut body).unwrap();
        assert_eq!(body, "输入\n");
        assert_eq!(env::var("APIMES_STUDIO_NODE_OPTIONS").unwrap(), "--trace-warnings");
        assert!(env::var_os("NODE_OPTIONS").is_none());
        assert_eq!(env::var("APIMES_STUDIO_CLI_COMMAND").unwrap(), "apimes");
        if exe.ends_with("APIMes Studio.exe") {
            assert_eq!(env::var("ELECTRON_RUN_AS_NODE").unwrap(), "1");
            assert_eq!(env::var("BUN_OPTIONS").unwrap(), "original");
            assert!(env::var_os("APIMES_STUDIO_CLI_APP_ROOT").is_none());
            assert!(args[0].ends_with(r"out\cli\index.js"));
            print!("electron");
        } else {
            assert!(exe.ends_with("apimes-studio-runtime.exe"));
            for name in ["BUN_OPTIONS", "BUN_BE_BUN", "ELECTRON_RUN_AS_NODE"] {
                assert!(env::var_os(name).is_none());
            }
            assert_eq!(&args[..2], ["--apimes-studio-internal-child", "cli"]);
            assert_eq!(args[2], "status");
            assert_eq!(args[3], "中文 \"x\"\nnext\\");
            assert!(Path::new(&env::var_os("APIMES_STUDIO_CLI_APP_ROOT").unwrap()).is_dir());
            print!("aot");
        }
        eprint!("诊断");
        exit(37);
    }

    let root = env::temp_dir().join(format!("启动 路径 {}", std::process::id()));
    let resources = root.join("resources");
    let launcher = resources.join("bin/apimes.exe");
    let out = resources.join("app.asar.unpacked/out");
    let bundle = resources.join("runtime/bun-aot");
    let profile = root.join("profile/runtime/bun-aot/1.2.3");
    for dir in [&resources.join("bin"), &out.join("cli"), &bundle, &profile] {
        fs::create_dir_all(dir).unwrap();
    }
    fs::copy(env::args_os().nth(1).unwrap(), &launcher).unwrap();
    fs::copy(&exe, root.join("APIMes Studio.exe")).unwrap();
    fs::write(out.join("cli/index.js"), "").unwrap();
    fs::write(out.join("package.json"), r#"{"version":"1.2.3"}"#).unwrap();
    let check = |first: &str, expected: &str| {
        let mut child = Command::new(&launcher)
            .current_dir(&root)
            .env("CLI_PROBE", "1")
            .env("APIMES_STUDIO_USER_DATA_PATH", root.join("profile"))
            .env("NODE_OPTIONS", "--trace-warnings")
            .env("BUN_OPTIONS", "original")
            .env("BUN_BE_BUN", "1")
            .env("ELECTRON_RUN_AS_NODE", "1")
            .args([first, "中文 \"x\"\nnext\\"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn().unwrap();
        child.stdin.take().unwrap().write_all("输入\n".as_bytes()).unwrap();
        let result = child.wait_with_output().unwrap();
        assert_eq!(result.status.code(), Some(37), "{result:?}");
        assert_eq!(result.stdout, expected.as_bytes());
        assert_eq!(result.stderr, "诊断".as_bytes());
    };
    let runtime = bundle.join("apimes-studio-runtime.exe");
    fs::copy(&exe, bundle.join("orca-runtime.exe")).unwrap();
    fs::write(profile.join(".cli-enabled"), "1").unwrap();
    check("status", "electron");
    fs::write(&runtime, "partial").unwrap();
    check("status", "electron");
    fs::copy(&exe, &runtime).unwrap();
    let locked = OpenOptions::new().read(true).share_mode(0).open(&runtime).unwrap();
    check("status", "electron");
    drop(locked);
    check("status", "aot");
    check("open", "electron");
    fs::remove_file(profile.join(".cli-enabled")).unwrap();
    check("status", "electron");
    fs::remove_dir_all(root).unwrap();
}
