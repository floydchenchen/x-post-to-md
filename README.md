# X Post to Markdown

A Chrome extension that saves any X (Twitter) post, thread or **X Article** as a clean Markdown file in one click — text, bold/italic, headings, lists, quotes, links, images (with captions), LaTeX formulas, code blocks, quoted posts and link cards.

一键把 X（Twitter）上的帖子、长推串（thread）或 **X 长文（Article）** 保存成 Markdown 文件：文字、加粗/斜体、标题、列表、引用、链接、图片（含图注）、LaTeX 公式、代码块、引用推文、链接卡片，尽量保持和原文一样的排版。

## Features

- **One click.** A Markdown button appears in the action bar of every post (next to share). Click to save, **Shift+click** to copy the Markdown instead.
- **Toolbar popup / shortcut.** Save or copy the open post from the toolbar icon, or press **Alt+Shift+M**.
- **Articles.** Long-form X Articles keep their structure: title, cover image, headings, lists, blockquotes, dividers, image captions, and display math (`$$ … $$` from the original TeX source).
- **Threads.** On a post's own page, the author's consecutive posts are exported together as one file.
- **Images saved locally.** By default images are downloaded at original resolution into `images/` next to the `.md`, so the file still works offline (Obsidian, Typora, VS Code …). You can switch to linking images on X instead.
- **Front matter.** Optional YAML header with title, author, source URL and dates.
- No servers, no tracking, no build step. Everything runs in your browser from the page you are looking at.

Output layout (inside your Downloads folder):

```
X Posts/
└── 2026-12-14 - iykshani - LLM post training and RL from the ground up, in depth/
    ├── 2026-12-14 - iykshani - LLM post training and RL from the ground up, in depth.md
    └── images/
        ├── 01.jpg
        ├── 02.png
        └── …
```

## Install

From source (until it is on the Chrome Web Store):

1. Download this repository (Code → Download ZIP) and unzip it, or `git clone` it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the folder that contains `manifest.json`.
4. Open any post on x.com: the new button is in the row with reply / repost / like.

安装：下载/克隆本仓库 → 打开 `chrome://extensions` → 打开右上角「开发者模式」→「加载已解压的扩展程序」→ 选择含有 `manifest.json` 的文件夹。之后在 x.com 每条帖子的操作栏里会多出一个 Markdown 按钮。

> If Chrome is set to "Ask where to save each file", it will ask once per file (the `.md` and each image). Turn that setting off, or choose "Link to images on X" in the popup.

## Options (toolbar popup)

| Option | Default | |
|---|---|---|
| Images | Download next to the .md file | or link to the images on X |
| Folder | `X Posts` | sub-folder of Downloads |
| Include the author's whole thread | on | only applies on a post's own page |
| YAML front matter | on | |

## How it works

X renders posts with stable `data-testid` hooks (`tweetText`, `tweetPhoto`, `User-Name`, …) and Articles with a Draft.js editor (`longformRichTextComponent`) where every block is a heading, list, blockquote or a `<section>` for media, dividers and `tex-block` formulas. `src/x2md.js` walks that DOM and writes Markdown; `src/background.js` saves the files with `chrome.downloads`.

```
src/x2md.js        DOM → Markdown converter (no dependencies)
src/content.js     adds the button, expands "Show more", sends results to the background
src/background.js  saves the .md and images, handles the keyboard shortcut
popup/             toolbar popup with options
```

## Known limits

- X changes its markup from time to time. If something breaks, please open an issue with the post URL.
- Videos are saved as their poster image with a link back to the post.
- Very long threads are virtualised by X: scroll through the thread once before exporting so every post is loaded.
- Long posts in a timeline are cut by X ("Show more"); the extension clicks it when it is a button, otherwise open the post first.

## Contributing

Issues and pull requests are welcome. There is no build step: edit the files and press the reload icon on `chrome://extensions`.

## License

[MIT](LICENSE)
