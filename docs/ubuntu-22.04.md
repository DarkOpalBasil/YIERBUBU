# Ubuntu 22.04 兼容说明

项目已将 Linux 发布包的构建基线调整为 **Ubuntu 22.04 amd64**，同时保留 Ubuntu 24.04 作为安装兼容性检查目标。相关流程尚需在 Linux CI 和实机上运行验证。

完整依赖安装、源码运行、打包和桌面操作说明见 [Ubuntu 22.04 / 24.04 指南](ubuntu-24.04.md)。

22.04 上请确认：

- 使用 **Ubuntu on Xorg（X11）** 会话，以获得全局键鼠同步；Wayland 下目前只响应桌宠窗口内输入。
- 启用本系统的 Universe、updates 和 security 软件源，再安装 `libwebkit2gtk-4.1-dev`。Tauri 2 使用 WebKitGTK 4.1，不能用 4.0 替代。
- 使用 Node.js 22、npm 和 Rust stable；22.04 的默认系统 Node.js 可能不满足项目构建要求。
- 需要同时支持 22.04 / 24.04 时，在 **22.04 上构建**；不要直接使用先前在 24.04 上生成的包。

准备好依赖后，在 Ubuntu 22.04 的项目目录执行：

```bash
npm ci
npm run tauri:build -- --bundles deb -- --locked
sudo apt install ./src-tauri/target/release/bundle/deb/*.deb
```

安装后执行 `yierbubu`，或从应用列表启动。CI 以同一个 22.04 构建的 `.deb` 检查两个系统的安装和动态库依赖，通过后才执行标签发布。

选择 22.04 作为构建基线符合 [Tauri 对 Debian/Ubuntu 二进制兼容性的建议](https://v2.tauri.app/distribute/debian/#limitations)。所需的 WebKitGTK 4.1 开发包可在 [Ubuntu jammy-updates 软件源](https://packages.ubuntu.com/jammy-updates/libwebkit2gtk-4.1-dev)中获取。
