# Ubuntu 22.04 / 24.04 构建与安装

本移植以 Ubuntu 22.04 / 24.04 amd64 + GNOME 的 **Ubuntu on Xorg（X11）** 会话为目标，使用 Tauri 2 / WebKitGTK 4.1。发布包在 **Ubuntu 22.04** 上构建，以降低系统库版本要求，并配置了在两个版本上的安装和动态库检查。Linux 后端、打包配置和构建测试已加入，尚需 Linux CI 和 Ubuntu 实机验收。本文保留原文件名，供既有链接继续使用；22.04 的注意事项也见 [Ubuntu 22.04 说明](ubuntu-22.04.md)。

Windows 安装程序不能在 Ubuntu 上运行；请在 Ubuntu 中重新构建，或使用 Ubuntu 构建工作流产生的 `.deb`。

## 桌面会话

在终端检查：

```bash
echo "$XDG_SESSION_TYPE"
```

为使用全局键鼠同步，请注销，在登录界面选择用户名后，点击齿轮并选择 **Ubuntu on Xorg**，再输入密码登录。重新检查应输出 `x11`。如果登录界面没有该选项，请确认系统安装了 Ubuntu 的 Xorg 会话。

| 功能 | X11 目标行为 | Wayland 限制 |
| --- | --- | --- |
| 双角色、待机动画、揉头、设置 | 可用 | 窗口内交互可用，需实机验证渲染 |
| 在其他应用输入时同步键鼠 | XInput 2.1 原始事件监听 | 本移植未实现；只响应桌宠窗口内输入 |
| 拖动、置顶、位置记忆、鼠标穿透 | 由 X11 窗口管理器处理，需实机验收 | 由合成器控制，可能不支持 |
| 右键菜单 | GTK 原生菜单 | GTK 原生菜单，需实机验收 |
| 系统托盘 | 需要 AppIndicator 支持 | 同样需要 AppIndicator 支持 |

仅设置 `GDK_BACKEND=x11` 并不能让 Wayland 会话获得全局输入能力。程序会识别 Wayland 会话，并在设置中说明限制；不会申请 root 或读取 `/dev/input`。

## 安装构建依赖

以下命令适用于 Ubuntu 22.04 / 24.04。先启用 Universe 软件源并更新索引，再安装构建依赖：

```bash
sudo apt update
sudo apt install -y software-properties-common
sudo add-apt-repository -y universe
sudo apt update
sudo apt install -y build-essential pkg-config curl wget file \
  libwebkit2gtk-4.1-dev libxdo-dev libssl-dev \
  libayatana-appindicator3-dev librsvg2-dev libx11-dev libxi-dev
```

依赖清单依据 [Tauri Linux 前置环境](https://v2.tauri.app/start/prerequisites/#linux)，增加了 X11 输入后端所需组件。

Ubuntu 22.04 的 [jammy-updates 软件源提供 `libwebkit2gtk-4.1-dev`](https://packages.ubuntu.com/jammy-updates/libwebkit2gtk-4.1-dev)。若提示无法定位软件包，确认启用了本发行版的 Universe、updates 和 security 软件源后，重新执行 `sudo apt update`。请使用 WebKitGTK **4.1**，不要替换成 4.0，也不要混入其他 Ubuntu 版本的软件源。

安装 Node.js 22 和 npm（可从 [Node.js 官网](https://nodejs.org/en/download) 获取），确认：

```bash
node --version
npm --version
```

Ubuntu 22.04 默认软件源的 Node.js 版本可能较旧，请确认实际使用的是 Node.js 22；不要直接沿用旧的系统 Node.js 来构建。

安装 Rust stable：

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
. "$HOME/.cargo/env"
rustc --version
cargo --version
```

如已安装 Rust，使用 `rustup update stable` 更新工具链。首次安装和构建需要联网下载依赖。

## 从源码运行

将修改后的整个项目复制到 Ubuntu，例如 `~/Projects/YIERBUBU`；无需复制 Windows 的 `node_modules`、`dist`、`.npm-cache` 和 `src-tauri/target`。在 Ubuntu 中重新安装依赖：

```bash
cd ~/Projects/YIERBUBU
npm ci
npm run build
npm run tauri:dev
```

这里的目录仅为示例，按实际位置调整。退出桌宠可用右键菜单或托盘菜单。只执行 `npm run dev` 是浏览器预览，不具备桌面后台输入能力。

## 生成并安装 .deb

需要同时兼容 22.04 / 24.04 时，请在 **Ubuntu 22.04** 上构建，再将生成的 `.deb` 安装到目标系统。在 24.04 上构建只适合用于 24.04，不应将该产物视为 22.04 兼容包。

如复用了曾在 24.04 上编译过的工作目录，请先执行 `cargo clean --manifest-path src-tauri/Cargo.toml` 清除旧的原生产物，再在 22.04 上构建。CI 的 Rust 缓存也按 22.04 基线隔离，避免恢复先前在较新系统编译的依赖。

```bash
npm run tauri:build -- --bundles deb -- --locked
ls src-tauri/target/release/bundle/deb/
sudo apt install ./src-tauri/target/release/bundle/deb/*.deb
```

应生成 `YIERBUBU_0.1.0_amd64.deb`（实际名称以目录内容为准）。如有多个旧版包，只选择本次生成的那个文件安装。使用 `apt install ./包名.deb` 可同时解析运行时依赖。

安装后从应用列表打开 **YIERBUBU**，或在终端执行：

```bash
yierbubu
```

本地构建的程序也可直接运行：

```bash
./src-tauri/target/release/yierbubu
```

运行程序无需 `sudo`。偏好设置保存在 `${XDG_CONFIG_HOME:-$HOME/.config}/local.yierbubu.app/desktop.json`。开机自启动使用桌面会话的 XDG autostart 机制。

CI 构建产物以 Ubuntu 22.04 为最低系统基线，不面向 20.04 等更旧版本。根据 [Tauri 的 Debian 打包说明](https://v2.tauri.app/distribute/debian/#limitations)，在最低目标系统上构建可避免引入较新系统的 glibc 要求；跨版本运行仍需安装依赖并验证，不能仅通过修改包名或声明依赖来获得兼容性。

## 托盘和恢复操作

Ubuntu GNOME 需要启用 AppIndicator 扩展才能显示托盘。如果托盘缺失，可安装：

```bash
sudo apt install gnome-shell-extension-appindicator
```

随后注销并重新登录，在系统扩展管理界面确认 AppIndicator 已启用。

隐藏桌宠或开启鼠标穿透后，可以通过托盘恢复。托盘不可见时，再次从应用列表启动 YIERBUBU 或执行 `yierbubu`；单实例处理会显示已有桌宠并关闭鼠标穿透。

## 验证与自动构建

运行输入解码和会话识别测试：

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

在隔离的 X11 服务器中测试按键订阅，无需向真实桌面注入按键：

```bash
sudo apt install -y xvfb xauth xdotool
xvfb-run -a cargo test --locked --manifest-path src-tauri/Cargo.toml \
  receives_raw_keys_on_x11 -- --ignored
```

`.github/workflows/linux.yml` 的流程为：

1. 在 Ubuntu 22.04 amd64 上运行前端检查、Rust 测试和 Xvfb 输入测试，并构建 `.deb`。
2. 将同一个包分别安装到 Ubuntu 22.04 / 24.04，校验 SHA256 和可执行文件的动态库依赖。
3. 两个版本的检查都通过后，`v*` 标签构建才将安装包和校验文件附加到 GitHub Release。

Actions 构建产物名为 `yierbubu-ubuntu-22.04-amd64-deb`，其中 22.04 表示构建基线。安装和动态库检查不等于桌面交互验收；仍需在两个版本上验证以下行为。工作流写入仓库后需实际触发运行，不能视为已经构建通过。

首次在 Ubuntu 实机运行时，请确认：

1. 背景透明、角色动画正常，拖动和缩放后仍位于可见屏幕内。
2. 在文本编辑器输入时，字母、左右修饰键及松键动作正确；移动鼠标、点击、滚动能唤醒桌宠。
3. 打开设置、暂停或隐藏桌宠时停止响应；关闭设置、恢复或显示后重新响应，无按键卡住。
4. 右键菜单的交班、隐藏、暂停、穿透、退出，以及托盘的隐藏、暂停、穿透、重置、退出动作每次只执行一次。
5. 隐藏或穿透后再次启动程序，可以恢复显示和点击；重启后偏好与位置保留。
6. 关闭应用后再启动、注销后自启动，以及从 Wayland 登录时的状态说明符合预期。

基于原始 Linux 移植的测试包已在 Ubuntu 24.04 amd64、GNOME Xorg、RTX 6000 Ada 和 NVIDIA 专有驱动上验证低于 100% 的缩放，以及开启和关闭按键投影时的动画呈现。整合当前主分支后仍需进行实机复测，Ubuntu 22.04 的安装和桌面行为也需单独验证。

Xorg 上透明窗口的画面由 GTK/Cairo 呈现，桌宠和按键投影共用同一帧。投影复用原有键帽和角色配色，光柱和淡出由 Canvas 绘制。
