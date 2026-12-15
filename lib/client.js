window.__ModuleLoader__.load({ id: "dsh-wsl-bridge", factory: (require) => { var module = { exports: {} }; var exports = module.exports;
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.tsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(client_exports);
var React3 = __toESM(require("react"), 1);

// src/shared.ts
var pluginId = "dsh-wsl-bridge";
var route = "/api/dsh-wsl-bridge/workspaces";
function matchWslPath(path) {
  const normalized = path.replaceAll("/", "\\").replace(/^\\\\\?\\UNC\\/iu, "\\\\");
  return normalized.match(/^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)?$/iu);
}

// src/picker.tsx
var React2 = __toESM(require("react"), 1);
var import_client = require("@deepseek-ai/dsh-client-ui-primitives/client");

// src/workspace-icons.ts
var React = __toESM(require("react"), 1);
var remoteFolder = "M20.5 9V8a2 2 0 0 0-2-2H11L8.5 3.5h-5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2H8M2 9h14";
var arrows = "M11.5 14H22l-3-3M22 19H11.5l3 3";
var svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-linecap="round" stroke-linejoin="round"><path d="${remoteFolder}" stroke-width="1.7"/><path d="${arrows}" stroke-width="2.2"/></svg>`;
var mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / contain no-repeat`;
var glyph = 'svg:is([data-icon="dsw-icon-folder-open-regular"],[data-icon="dsw-icon-folder-close-regular"])';
var marked = "data-dsh-wsl-folder";
var arrowStyle = "body { --dsh-wsl-arrows: #0086b8 } body[data-ds-dark-theme] { --dsh-wsl-arrows: #26d3ff }";
function bindWorkspaceIcons(source) {
  const style = document.createElement("style");
  style.dataset.dshWsl = "folders";
  document.head.append(style);
  function update() {
    const ids = source.getSnapshot().items.filter((item) => matchWslPath(item.path)).map(({ workspaceId }) => {
      const id = workspaceId.replace(/[^a-z0-9_-]/giu, (c) => "\\" + c.codePointAt(0).toString(16) + " ");
      return `[data-row-key="workspace:${id}"]`;
    });
    const folder = `[data-slot="sidebar.workspaces"] :is(${ids.join(",")}) > span > ${glyph}, [${marked}] ${glyph}`;
    const css = ids.length ? `${folder} {
      background: linear-gradient(var(--dsh-wsl-arrows) 0 100%) right bottom / 59% 59% no-repeat, currentColor;
      mask: ${mask}
    }
    :is(${folder}) > use { display: none }
    ${arrowStyle}` : "";
    if (style.textContent !== css) style.textContent = css;
  }
  const unsubscribe = source.subscribe(update);
  update();
  return () => {
    unsubscribe();
    style.remove();
  };
}
function decorateMenu(items, anchor) {
  const paths = new Set(items.filter((item) => matchWslPath(item.path)).map((item) => item.path));
  const titles = /* @__PURE__ */ new Map();
  for (const item of items) titles.set(item.title, !titles.has(item.title) && paths.has(item.path));
  let menu;
  function refresh() {
    if (!menu) return;
    for (const row2 of menu.querySelectorAll('button[role="menuitem"]')) {
      if (!row2.querySelector(glyph)) continue;
      const path = row2.querySelector("[title]")?.getAttribute("title");
      row2.toggleAttribute(marked, path ? paths.has(path) : !!titles.get(row2.textContent ?? ""));
    }
  }
  const rows = new window.MutationObserver(refresh);
  function attach() {
    if (menu?.isConnected) return;
    rows.disconnect();
    const name = anchor?.style.getPropertyValue("anchor-name");
    menu = [...document.body.querySelectorAll(":scope > [data-menu-material]:not([aria-hidden])")].find((element) => name ? element.style.getPropertyValue("position-anchor") === name : element.querySelector('[data-icon="dsw-icon-plus-outline-regular"]'));
    if (!menu) return;
    rows.observe(menu, { childList: true, subtree: true, characterData: true, attributeFilter: ["title"] });
    refresh();
  }
  const portal = new window.MutationObserver(attach);
  portal.observe(document.body, { childList: true });
  attach();
  return () => {
    portal.disconnect();
    rows.disconnect();
    for (const row2 of menu?.querySelectorAll(`[${marked}]`) ?? []) row2.removeAttribute(marked);
  };
}
function ConversationPicker({ open, anchorRef, selectedId, onPick, onClose, useWorkspaces, renderFactorySlot }) {
  const items = useWorkspaces((snapshot) => snapshot.items);
  const remote = items.some((item) => item.workspaceId === selectedId && matchWslPath(item.path));
  React.useLayoutEffect(() => {
    const button2 = anchorRef?.current;
    if (!remote || !button2) return;
    button2.setAttribute(marked, "");
    return () => button2.removeAttribute(marked);
  }, [anchorRef, remote]);
  React.useLayoutEffect(() => {
    if (open && items.some((item) => matchWslPath(item.path))) return decorateMenu(items, anchorRef?.current);
  }, [open, items, anchorRef]);
  return renderFactorySlot("workspace.picker", { open, anchorRef, selectedId, onPick, onClose }, { fallback: null });
}

// src/picker.tsx
var directoryFlows = [
  "sidebar.workspaces.directoryFlow",
  "conversation.hero.workspace.directoryFlow",
  "workspace.picker.directoryFlow"
];
async function request(signal, body) {
  const url = new URL(route.slice(1), document.baseURI);
  const response = await window.fetch(url, {
    signal,
    cache: "no-store",
    mode: "same-origin",
    ...body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error ?? `\u8BF7\u6C42\u5931\u8D25 (${response.status})`);
  return data;
}
function DirectoryFlow(props) {
  return props.open ? /* @__PURE__ */ React2.createElement(Picker, { ...props }) : null;
}
function Picker({ renderFactorySlot, open, busy, onPicked, onCancel, onError }) {
  const [mode, setMode] = React2.useState();
  if (mode === "local") {
    const desktop = window.__DSH_DIRECTORY_PICKER__;
    const factory = typeof desktop?.pick === "function" ? "directory.browser.native" : "directory.browser";
    return renderFactorySlot(factory, { open, busy, onPicked, onCancel, onError }, { fallback: null });
  }
  if (mode === "wsl") {
    return /* @__PURE__ */ React2.createElement(WslPicker, { onBack: () => setMode(void 0), ...{ busy, onPicked, onCancel } });
  }
  return /* @__PURE__ */ React2.createElement(import_client.Modal, { open: true, title: "\u6DFB\u52A0\u5DE5\u4F5C\u533A", closeLabel: "\u5173\u95ED", onClose: onCancel }, /* @__PURE__ */ React2.createElement("style", null, pickerStyle), /* @__PURE__ */ React2.createElement("div", { className: "dsh-wsl-choices" }, /* @__PURE__ */ React2.createElement(import_client.Button, { "data-modal-autofocus": "", disabled: busy, onClick: () => setMode("local") }, /* @__PURE__ */ React2.createElement(import_client.IconFolderCloseRegular, { size: 20 }), "\u672C\u673A\u6587\u4EF6\u5939"), /* @__PURE__ */ React2.createElement(import_client.Button, { disabled: busy, onClick: () => setMode("wsl") }, /* @__PURE__ */ React2.createElement(
    "svg",
    {
      "aria-hidden": "true",
      width: "20",
      height: "20",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "1.6",
      strokeLinecap: "round",
      strokeLinejoin: "round"
    },
    /* @__PURE__ */ React2.createElement("path", { d: remoteFolder }),
    /* @__PURE__ */ React2.createElement("path", { d: arrows, stroke: "var(--dsh-wsl-arrows)", strokeWidth: "2.2" })
  ), "WSL 2 \u5DE5\u4F5C\u533A")));
}
function WslPicker({ onBack, onPicked, onCancel, busy: adopting }) {
  const id = React2.useId();
  const [names, setNames] = React2.useState([]);
  const [distro, setDistro] = React2.useState("");
  const [path, setPath] = React2.useState("~");
  const [listing, setListing] = React2.useState();
  const [pending, setPending] = React2.useState();
  const [error, setError] = React2.useState("");
  const [busy, setBusy] = React2.useState("");
  const [progress, setProgress] = React2.useState("");
  const active = React2.useRef(null);
  React2.useEffect(() => {
    if (!busy || !distro) return;
    const monitor = new AbortController();
    const { signal } = monitor;
    async function poll() {
      try {
        const status = await request(signal, { op: "status", distro });
        if (!signal.aborted) setProgress(status.progress ?? "");
      } catch {
      }
      if (!signal.aborted) timer = window.setTimeout(poll, 750);
    }
    let timer = window.setTimeout(poll, 500);
    return () => {
      window.clearTimeout(timer);
      monitor.abort();
    };
  }, [busy, distro]);
  function cancel() {
    active.current?.abort();
    active.current = null;
    setBusy("");
    setProgress("");
  }
  function run(label, job, done) {
    active.current?.abort();
    const controller = active.current = new AbortController();
    setBusy(label);
    setProgress("");
    setPending(void 0);
    setError("");
    void job(controller.signal).then((result) => {
      if (!controller.signal.aborted) done(result);
    }).catch((reason) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    }).finally(() => {
      if (!controller.signal.aborted) setBusy("");
    });
  }
  function choose(value) {
    setDistro(value);
    setPath("~");
    setListing(void 0);
    setError("");
    setPending(void 0);
  }
  function refresh() {
    run("\u6B63\u5728\u67E5\u627E WSL 2 \u53D1\u884C\u7248\u2026", (signal) => request(signal), ({ distros }) => {
      setNames(distros);
      choose(distros.includes(distro) ? distro : distros[0] ?? "");
      if (!distros.length) setError("\u672A\u627E\u5230 WSL 2 \u53D1\u884C\u7248\u3002\u8BF7\u5728 Windows \u8FD0\u884C wsl.exe -l -v \u68C0\u67E5\u7248\u672C\u3002");
    });
  }
  React2.useEffect(() => {
    refresh();
    return () => active.current?.abort();
  }, []);
  function browse(value) {
    run("\u6B63\u5728\u8BFB\u53D6 Linux \u76EE\u5F55\u2026", (signal) => request(signal, { op: "browse", distro, path: value }), (data) => {
      setPath(data.path);
      setListing(data);
    });
  }
  function pick() {
    if (pending) return onPicked(pending.path);
    run("\u6B63\u5728\u9A8C\u8BC1\u9879\u76EE\u76EE\u5F55\u2026", (signal) => request(signal, { op: "pick", distro, path }), (result) => {
      if (result.warning) setPending({ path: result.path, warning: result.warning });
      else onPicked(result.path);
    });
  }
  function close() {
    if (adopting) return;
    cancel();
    onCancel();
  }
  return /* @__PURE__ */ React2.createElement(
    import_client.Modal,
    {
      open: true,
      title: "\u6DFB\u52A0 WSL 2 \u5DE5\u4F5C\u533A",
      className: "dsh-wsl-dialog",
      contentClassName: "dsh-wsl-content",
      closeLabel: "\u5173\u95ED",
      onClose: close,
      footer: /* @__PURE__ */ React2.createElement(React2.Fragment, null, /* @__PURE__ */ React2.createElement(import_client.Button, { style: { marginRight: "auto" }, disabled: adopting, onClick: () => {
        cancel();
        onBack();
      } }, "\u8FD4\u56DE"), /* @__PURE__ */ React2.createElement(import_client.Button, { variant: "outline", disabled: adopting, onClick: busy ? cancel : close }, "\u53D6\u6D88"), /* @__PURE__ */ React2.createElement(import_client.Button, { variant: "primary", disabled: !!busy || adopting || !distro || !path, onClick: pick }, adopting ? "\u6B63\u5728\u6DFB\u52A0\u2026" : pending ? "\u7EE7\u7EED\u6DFB\u52A0" : "\u6DFB\u52A0\u5DE5\u4F5C\u533A"))
    },
    /* @__PURE__ */ React2.createElement("style", null, pickerStyle),
    /* @__PURE__ */ React2.createElement("fieldset", { className: "dsh-wsl-fields", disabled: !!busy || adopting }, /* @__PURE__ */ React2.createElement("label", { htmlFor: id + "-distro" }, "\u53D1\u884C\u7248"), /* @__PURE__ */ React2.createElement("select", { id: id + "-distro", value: distro, disabled: !names.length, onChange: (event) => choose(event.target.value) }, names.map((name) => /* @__PURE__ */ React2.createElement("option", { key: name }, name))), /* @__PURE__ */ React2.createElement(import_client.Button, { variant: "outline", onClick: refresh }, "\u5237\u65B0"), /* @__PURE__ */ React2.createElement("label", { htmlFor: id + "-path" }, "\u76EE\u5F55"), /* @__PURE__ */ React2.createElement(
      "input",
      {
        id: id + "-path",
        value: path,
        disabled: !distro,
        placeholder: "/home/me/project",
        spellCheck: false,
        onKeyDown: (event) => {
          if (event.key === "Enter" && path && !event.nativeEvent.isComposing) {
            event.preventDefault();
            browse(path);
          }
        },
        onChange: (event) => {
          setPath(event.target.value);
          setListing(void 0);
          setPending(void 0);
          setError("");
        }
      }
    ), /* @__PURE__ */ React2.createElement(import_client.Button, { variant: "outline", disabled: !distro || !path, onClick: () => browse(path) }, "\u6D4F\u89C8"), listing && /* @__PURE__ */ React2.createElement("div", { className: "dsh-wsl-list" }, /* @__PURE__ */ React2.createElement("div", null, /* @__PURE__ */ React2.createElement(import_client.Button, { size: "sm", disabled: path === "/", onClick: () => browse(path.slice(0, path.lastIndexOf("/")) || "/") }, "\u4E0A\u4E00\u7EA7"), /* @__PURE__ */ React2.createElement(import_client.Button, { size: "sm", onClick: () => browse(listing.home) }, "\u4E3B\u76EE\u5F55")), /* @__PURE__ */ React2.createElement("div", { key: listing.path, className: "dsh-wsl-folders" }, listing.folders.map((name) => /* @__PURE__ */ React2.createElement(
      import_client.Button,
      {
        key: name,
        size: "sm",
        title: name,
        onClick: () => browse((path === "/" ? "" : path) + "/" + name)
      },
      /* @__PURE__ */ React2.createElement(import_client.IconFolderCloseRegular, { size: 16 }),
      /* @__PURE__ */ React2.createElement("span", null, name)
    )), !listing.folders.length && /* @__PURE__ */ React2.createElement("p", null, "\u6CA1\u6709\u53EF\u663E\u793A\u7684\u5B50\u76EE\u5F55\uFF0C\u53EF\u76F4\u63A5\u6DFB\u52A0\u5F53\u524D\u76EE\u5F55\u3002"), listing.truncated && /* @__PURE__ */ React2.createElement("p", null, "\u4EC5\u663E\u793A\u524D 500 \u4E2A\u5B50\u76EE\u5F55\uFF0C\u5176\u4ED6\u76EE\u5F55\u53EF\u76F4\u63A5\u8F93\u5165\u8DEF\u5F84\u3002")))),
    /* @__PURE__ */ React2.createElement("div", { className: "dsh-wsl-hint", role: "status" }, busy ? progress || busy : listing ? "\u9690\u85CF\u76EE\u5F55\u548C\u7B26\u53F7\u94FE\u63A5\u53EF\u76F4\u63A5\u8F93\u5165\u8DEF\u5F84\u3002" : "\u8F93\u5165 Linux \u8DEF\u5F84\u6216\u4ECE\u4E3B\u76EE\u5F55\u6D4F\u89C8\u3002\u9996\u6B21\u8FDE\u63A5\u4F1A\u81EA\u52A8\u51C6\u5907\u6240\u9700\u7EC4\u4EF6\u3002"),
    listing && !listing.sandbox && /* @__PURE__ */ React2.createElement("div", { role: "alert" }, "\u672A\u68C0\u6D4B\u5230 Linux \u6C99\u7BB1\u3002\u53D7\u9650\u547D\u4EE4\u5C06\u88AB\u62D2\u7EDD\uFF0C\u8BF7\u68C0\u67E5 bubblewrap \u6216 Landlock\u3002"),
    (pending || listing?.warning) && /* @__PURE__ */ React2.createElement("div", { role: "alert" }, "\u6587\u4EF6\u641C\u7D22\u6682\u4E0D\u53EF\u7528\uFF0C\u5176\u4ED6\u529F\u80FD\u53EF\u4EE5\u7EE7\u7EED\u4F7F\u7528\u3002", pending?.warning ?? listing?.warning),
    error && /* @__PURE__ */ React2.createElement("div", { role: "alert" }, error)
  );
}
var pickerStyle = `
${arrowStyle}
.dsh-wsl-choices { display: grid; gap: 4px }
.dsh-wsl-choices button, .dsh-wsl-folders button { justify-content: flex-start; gap: 10px; width: 100% }
.dsh-wsl-choices button { height: 42px; padding: 0 10px }
.dsh-wsl-choices button::after { content: ''; margin-left: auto; width: 6px; height: 6px;
  border: solid var(--dsw-alias-label-tertiary); border-width: 1.5px 1.5px 0 0; transform: rotate(45deg) }
.dsh-wsl-choices svg, .dsh-wsl-folders svg { flex: none; color: var(--dsw-alias-label-secondary) }
[role="dialog"].dsh-wsl-dialog { width: min(548px,100%); max-height: 100%; font-size: 14px }
.dsh-wsl-content { overflow-y: auto }
.dsh-wsl-fields { margin: 0; padding: 0; border: none; min-width: 0; display: grid;
  align-items: center; grid-template-columns: auto minmax(0,1fr) auto; gap: 12px 10px }
.dsh-wsl-fields input, .dsh-wsl-fields select, .dsh-wsl-list { border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px }
.dsh-wsl-fields input, .dsh-wsl-fields select { box-sizing: border-box; min-width: 0; height: 36px;
  background: var(--dsw-alias-bg-layer-2); font: inherit; color: inherit; padding: 0 10px }
.dsh-wsl-list { grid-column: 1/-1; min-width: 0; padding: 4px }
.dsh-wsl-folders { overflow-y: auto; max-height: clamp(56px, 100vh - 390px, 230px); padding-top: 4px; border-top: 1px solid var(--dsw-alias-border-l2) }
.dsh-wsl-folders span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.dsh-wsl-hint, .dsh-wsl-folders p { margin: 10px 0 0; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary) }
.dsh-wsl-folders p { margin: 8px 10px }
.dsh-wsl-dialog [role="alert"] { margin-top: 8px; overflow-wrap: anywhere; font-size: 13px; line-height: 1.6 }
`;

// src/updates.ts
var currentVersion = "0.3.0";
var repository = "tayvey/" + pluginId;
var api = "https://api.github.com/repos/" + repository;
var commitPattern = /^[0-9a-f]{40}$/;
var versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
var pinnedGitHub = /^(?:github:|git@github\.com:|(?:git\+)?(?:https?|ssh|git):\/\/(?:git@)?github\.com\/)([^/#]+\/[^/#]+?)(?:\.git)?#[0-9a-f]{40}$/i;
var CheckError = class extends Error {
};
function parts(version) {
  if (!versionPattern.test(version)) {
    throw new CheckError("\u6682\u65F6\u65E0\u6CD5\u8BC6\u522B GitHub \u4E0A\u7684\u7248\u672C\u53F7\u3002");
  }
  const values = version.split(".").map(Number);
  if (!values.every(Number.isSafeInteger)) throw new CheckError("\u7248\u672C\u53F7\u65E0\u6548\u3002");
  return values;
}
function compareVersions(version, installed) {
  const left = parts(version);
  const right = parts(installed);
  const first = left.findIndex((part, index) => part !== right[index]);
  return first === -1 ? 0 : left[first] - right[first];
}
async function github(path, signal, { raw = false, optional = false } = {}) {
  const response = await window.fetch(api + path, {
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    headers: { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json" }
  });
  if (response.status === 404) {
    if (optional) return null;
    if (path.startsWith("/tags?")) throw new CheckError("\u6682\u65F6\u65E0\u6CD5\u8BBF\u95EE\u66F4\u65B0\u4ED3\u5E93 " + repository + "\uFF08GitHub 404\uFF09\u3002");
    if (path === "/git/ref/heads/main") throw new CheckError("\u66F4\u65B0\u4ED3\u5E93\u6682\u65E0\u6B63\u5F0F\u7248\u6216\u53EF\u7528\u7684 main \u5206\u652F\u3002");
  }
  if (response.status === 403 || response.status === 429) {
    throw new CheckError("GitHub \u6682\u65F6\u9650\u5236\u4E86\u8BBF\u95EE\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002");
  }
  if (!response.ok) throw new CheckError("GitHub \u8FD4\u56DE HTTP " + response.status + "\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
  return response.json();
}
async function stableTags(signal) {
  const versions = /* @__PURE__ */ new Map();
  for (let page = 1; ; page++) {
    const tags = await github("/tags?per_page=100&page=" + page, signal);
    if (!Array.isArray(tags)) throw new CheckError("\u65E0\u6CD5\u8BFB\u53D6 GitHub \u7248\u672C\u6807\u7B7E\u3002");
    for (const tag of tags) {
      if (typeof tag?.name !== "string") throw new CheckError("\u65E0\u6CD5\u8BC6\u522B GitHub \u7248\u672C\u6807\u7B7E\u3002");
      const version = tag.name.replace(/^v/, "");
      if (!versionPattern.test(version) || versions.has(version)) continue;
      versions.set(version, { name: tag.name, version, sha: tag.commit?.sha });
    }
    if (tags.length < 100) break;
  }
  return [...versions.values()].sort((a, b) => compareVersions(b.version, a.version));
}
async function readNotes(tag, signal) {
  const release = await github("/releases/tags/" + tag.name, signal, { optional: true });
  if (release && release.tag_name !== tag.name) throw new CheckError("\u66F4\u65B0\u8BF4\u660E\u4E0E\u6240\u9009\u7248\u672C\u4E0D\u4E00\u81F4\u3002");
  if (typeof release?.body === "string" && release.body.trim()) return release.body.trim();
  const ref = await github("/git/ref/tags/" + tag.name, signal);
  if (ref?.object?.type === "commit") {
    if (ref.object.sha !== tag.sha) throw new CheckError("\u7248\u672C\u6807\u7B7E\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u66F4\u65B0\u3002");
    return "";
  }
  if (ref?.object?.type !== "tag" || !commitPattern.test(ref.object.sha)) {
    throw new CheckError("\u65E0\u6CD5\u8BFB\u53D6\u7248\u672C\u6807\u7B7E\u3002");
  }
  const annotation = await github("/git/tags/" + ref.object.sha, signal);
  if (annotation?.tag !== tag.name || annotation.object?.type !== "commit" || annotation.object.sha !== tag.sha) {
    throw new CheckError("\u7248\u672C\u6807\u7B7E\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u66F4\u65B0\u3002");
  }
  const text = typeof annotation.message === "string" ? annotation.message.trim() : "";
  const [title, ...body] = text.split(/\r?\n/);
  return title === pluginId + " " + tag.name || title === tag.name ? body.join("\n").trim() : text;
}
var reinstall = "\u5F53\u524D\u5B89\u88C5\u65B9\u5F0F\u4E0D\u652F\u6301\u76F4\u63A5\u66F4\u65B0\u3002\u8BF7\u590D\u5236\u65B0\u7248\u5730\u5740\uFF0C\u7ED3\u675F WSL \u4EFB\u52A1\u5E76\u5173\u95ED\u7EC8\u7AEF\uFF0C\u5728\u300C\u63D2\u4EF6\u300D\u4E2D\u5378\u8F7D\u65E7\u7248\uFF0C\u518D\u7528\u6B64\u5730\u5740\u5B89\u88C5\u5E76\u91CD\u542F DSH\u3002";
function createUpdates(manager) {
  let state = { phase: "idle", message: "" };
  const listeners = /* @__PURE__ */ new Set();
  const lifetime = new AbortController();
  let cached;
  function publish(next) {
    if (lifetime.signal.aborted) return;
    state = next;
    for (const listener of listeners) listener();
  }
  function message(text) {
    publish({ phase: "message", message: text });
  }
  async function latest() {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(1e4)]);
    const tags = await stableTags(signal);
    const tag = tags[0];
    let sha = tag?.sha;
    if (!tag) {
      const ref = await github("/git/ref/heads/main", signal);
      if (ref?.object?.type === "commit") sha = ref.object.sha;
    }
    if (typeof sha !== "string" || !commitPattern.test(sha)) {
      throw new CheckError("\u65E0\u6CD5\u786E\u8BA4 GitHub \u4E0A\u7684\u6700\u65B0\u63D0\u4EA4\u3002");
    }
    const spec = "github:" + repository + "#" + sha;
    const source = tag ? "\u6B63\u5F0F\u7248" : "main";
    if (cached?.spec !== spec) {
      const pkg = await github("/contents/package.json?ref=" + sha, signal, { raw: true });
      if (pkg?.name !== pluginId || typeof pkg.version !== "string" || typeof pkg.dsh?.bundle?.patch !== "string" || !pkg.dsh.bundle.patch.trim()) {
        throw new CheckError("GitHub \u4E0A\u7684\u63D2\u4EF6\u4FE1\u606F\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
      }
      parts(pkg.version);
      cached = { spec, version: pkg.version };
    }
    if (tag && tag.version !== cached.version) throw new CheckError("\u7248\u672C\u6807\u7B7E\u4E0E\u63D2\u4EF6\u7248\u672C\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u505C\u6B62\u66F4\u65B0\u3002");
    return { ...cached, source, tags };
  }
  async function loadNotes(tag, cancelled) {
    const signal = AbortSignal.any([lifetime.signal, cancelled, AbortSignal.timeout(1e4)]);
    try {
      return { text: await readNotes(tag, signal) };
    } catch (error) {
      return { error: error instanceof CheckError ? error.message : "\u8BFB\u53D6\u66F4\u65B0\u5185\u5BB9\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002" };
    }
  }
  async function check() {
    if (state.phase === "checking" || state.phase === "installing" || lifetime.signal.aborted) return;
    publish({ phase: "checking", message: "\u6B63\u5728\u68C0\u67E5\u66F4\u65B0\u2026" });
    let release;
    try {
      release = await latest();
      if (compareVersions(release.version, currentVersion) <= 0) {
        return publish({ phase: "current", release, message: release.version === currentVersion ? "\u5DF2\u662F\u6700\u65B0\u7248\u672C \xB7 " + release.source : "\u5F53\u524D\u7248\u672C\u9AD8\u4E8E " + release.source + " v" + release.version + "\uFF0C\u65E0\u9700\u66F4\u65B0\u3002" });
      }
    } catch (error) {
      return message(error instanceof CheckError ? error.message : "\u68C0\u67E5\u66F4\u65B0\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u548C GitHub \u4EE3\u7406\u540E\u91CD\u8BD5\u3002");
    }
    try {
      const service = manager();
      const result = await service?.listBundles({ names: [pluginId] });
      const bundle = result?.ok && result.value.find((item) => item.name === pluginId);
      if (bundle && bundle.version && bundle.version !== currentVersion) {
        return message("\u5DF2\u5B89\u88C5\u7684\u7248\u672C\u4E0E\u5F53\u524D\u8FD0\u884C\u7248\u672C\u4E0D\u540C\uFF0C\u8BF7\u91CD\u542F DSH \u540E\u518D\u68C0\u67E5\u3002");
      }
      if (service && bundle && bundle.version === currentVersion && bundle.update === "git" && pinnedGitHub.exec(bundle.source ?? "")?.[1] === repository && typeof service.updateBundle === "function") {
        return publish({ phase: "available", release, message: "\u8BF7\u5148\u7ED3\u675F WSL \u4EFB\u52A1\u5E76\u5173\u95ED\u7EC8\u7AEF\u3002DSH \u5B89\u88C5\u66F4\u65B0\u65F6\u53EF\u80FD\u4F1A\u6682\u65F6\u5173\u95ED\u8BBE\u7F6E\u9875\u3002" });
      }
      if (bundle) return publish({ phase: "manual", release, message: reinstall });
    } catch {
    }
    publish({ phase: "manual", release, message: "\u5F53\u524D\u65E0\u6CD5\u4F7F\u7528\u63D2\u4EF6\u7BA1\u7406\u5668\u66F4\u65B0\uFF0C\u8BF7\u5728\u6709\u7BA1\u7406\u6743\u9650\u7684 DSH \u4E2D\u7528\u4E0B\u65B9\u5730\u5740\u91CD\u65B0\u5B89\u88C5\u3002" });
  }
  async function install() {
    if (state.phase !== "available" || lifetime.signal.aborted) return;
    const { release } = state;
    publish({ phase: "installing", message: "\u6B63\u5728\u5B89\u88C5 v" + release.version + "\uFF0C\u8BF7\u7A0D\u5019\u2026" });
    try {
      const service = manager();
      if (!service) return publish({ phase: "manual", release, message: reinstall });
      const answer = await service.updateBundle(pluginId, release.version, { spec: release.spec });
      if (!answer.ok) return message("\u672A\u80FD\u786E\u8BA4\u66F4\u65B0\u7ED3\u679C\uFF0C\u8BF7\u5728\u300C\u63D2\u4EF6\u300D\u4E2D\u67E5\u770B\u5B89\u88C5\u72B6\u6001\u3002");
      const { step, result, restore } = answer.value;
      if (step === "install" && result.application === "restart-required") {
        return message("\u5DF2\u5B89\u88C5 v" + release.version + "\uFF0C\u8BF7\u5B8C\u5168\u9000\u51FA\u5E76\u91CD\u542F DSH\u3002");
      }
      if (step === "install" && result.application === "applied") {
        return message("\u5DF2\u5B89\u88C5 v" + release.version + "\u3002\u82E5\u7248\u672C\u53F7\u672A\u5237\u65B0\uFF0C\u8BF7\u91CD\u542F DSH\u3002");
      }
      if (restore?.application === "applied" || restore?.application === "restart-required") {
        return message("\u66F4\u65B0\u5931\u8D25\uFF0CDSH \u5DF2\u6062\u590D\u65E7\u7248\u3002\u8BF7\u91CD\u542F\u540E\u518D\u8BD5\u3002");
      }
      if (restore) return publish({ phase: "manual", release, message: "\u66F4\u65B0\u5931\u8D25\uFF0CDSH \u672A\u80FD\u6062\u590D\u65E7\u7248\u3002\u8BF7\u5728\u300C\u63D2\u4EF6\u300D\u4E2D\u68C0\u67E5\u5B89\u88C5\u72B6\u6001\uFF0C\u4F7F\u7528\u4E0B\u65B9\u5730\u5740\u91CD\u65B0\u5B89\u88C5\u3002" });
      if (result.failedAt === "spec-host") return message("DSH \u65E0\u6CD5\u8BBF\u95EE GitHub\uFF0C\u8BF7\u68C0\u67E5 Git \u4EE3\u7406\u540E\u91CD\u8BD5\u3002");
      publish({ phase: "manual", release, message: "\u66F4\u65B0\u672A\u5B8C\u6210\uFF0C\u8BF7\u5148\u5728\u300C\u63D2\u4EF6\u300D\u4E2D\u68C0\u67E5\u5B89\u88C5\u72B6\u6001\uFF0C\u5FC5\u8981\u65F6\u7528\u4E0B\u65B9\u5730\u5740\u91CD\u65B0\u5B89\u88C5\u3002" });
    } catch {
      message("\u66F4\u65B0\u8FDE\u63A5\u4E2D\u65AD\uFF0C\u8BF7\u5728\u300C\u63D2\u4EF6\u300D\u4E2D\u67E5\u770B\u5B89\u88C5\u72B6\u6001\u3002");
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check,
    install,
    loadNotes,
    dispose: () => lifetime.abort()
  };
}

// src/client.tsx
var accent = "var(--dsw-alias-accent-primary, #3569df)";
var border = "1px solid var(--dsw-alias-border-l2, #8885)";
var muted = { fontSize: 12, color: "var(--dsw-alias-label-secondary, currentColor)", lineHeight: 1.6 };
var control = {
  border,
  borderRadius: 8,
  font: "inherit",
  background: "transparent",
  color: "inherit",
  padding: "7px 10px",
  minWidth: 0
};
var button = { ...control, cursor: "pointer", whiteSpace: "nowrap" };
var row = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
function Terminal({ size, active }) {
  return /* @__PURE__ */ React3.createElement(
    "svg",
    {
      "aria-hidden": "true",
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: active ? 2 : 1.7,
      strokeLinecap: "round",
      strokeLinejoin: "round"
    },
    /* @__PURE__ */ React3.createElement("rect", { x: "2.5", y: "4", width: "19", height: "16", rx: "3" }),
    /* @__PURE__ */ React3.createElement("path", { d: "m7 9 3 3-3 3m6 0h4" })
  );
}
function NotesPanel({ tags, updates }) {
  const id = React3.useId();
  const [open, setOpen] = React3.useState(false);
  const [tag, setTag] = React3.useState(tags[0]);
  const [cache, setCache] = React3.useState({});
  const notes = cache[tag.name];
  React3.useEffect(() => {
    if (!open || notes) return;
    const controller = new AbortController();
    void updates.loadNotes(tag, controller.signal).then((result) => {
      if (!controller.signal.aborted) setCache((previous) => ({ ...previous, [tag.name]: result }));
    });
    return () => controller.abort();
  }, [open, notes, tag, updates]);
  return /* @__PURE__ */ React3.createElement(React3.Fragment, null, /* @__PURE__ */ React3.createElement(
    "button",
    {
      type: "button",
      "aria-expanded": open,
      "aria-controls": id,
      onClick: () => setOpen(!open),
      style: { font: "inherit", color: accent, cursor: "pointer", padding: 0, border: 0, background: "none" }
    },
    open ? "\u6536\u8D77\u66F4\u65B0\u5185\u5BB9" : "\u67E5\u770B\u66F4\u65B0\u5185\u5BB9"
  ), /* @__PURE__ */ React3.createElement("div", { id, hidden: !open, style: {
    border,
    borderRadius: 10,
    padding: "10px 14px",
    flex: "0 0 100%",
    minWidth: 0,
    boxSizing: "border-box",
    color: "var(--dsw-alias-label-primary, inherit)",
    fontSize: 13
  } }, open && /* @__PURE__ */ React3.createElement(React3.Fragment, null, tags.length > 1 ? /* @__PURE__ */ React3.createElement(
    "select",
    {
      "aria-label": "\u66F4\u65B0\u5185\u5BB9\u7248\u672C",
      value: tag.name,
      style: { ...button, padding: "2px 6px" },
      onChange: (event) => setTag(tags[event.currentTarget.selectedIndex])
    },
    tags.map((item) => /* @__PURE__ */ React3.createElement("option", { key: item.name, value: item.name, style: { background: "Canvas", color: "CanvasText" } }, "v", item.version, item.version === currentVersion ? "\uFF08\u5F53\u524D\uFF09" : item === tags[0] ? "\uFF08\u6700\u65B0\uFF09" : ""))
  ) : /* @__PURE__ */ React3.createElement("strong", null, "v", tag.version), /* @__PURE__ */ React3.createElement("div", { role: "status", style: {
    marginTop: 6,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    maxHeight: 240,
    overflowY: "auto",
    userSelect: "text"
  } }, !notes ? "\u6B63\u5728\u8BFB\u53D6\u66F4\u65B0\u5185\u5BB9\u2026" : "error" in notes ? /* @__PURE__ */ React3.createElement(React3.Fragment, null, notes.error, " ", /* @__PURE__ */ React3.createElement(
    "button",
    {
      type: "button",
      style: button,
      onClick: () => setCache({ ...cache, [tag.name]: void 0 })
    },
    "\u91CD\u8BD5"
  )) : notes.text || "\u6B64\u7248\u672C\u6682\u65E0\u66F4\u65B0\u8BF4\u660E\u3002"))));
}
function UpdatePanel({ updates }) {
  const state = React3.useSyncExternalStore(updates.subscribe, updates.getSnapshot);
  const [copyStatus, setCopyStatus] = React3.useState("");
  const busy = state.phase === "checking" || state.phase === "installing";
  React3.useEffect(() => {
    void updates.check();
  }, [updates]);
  const copy = async (spec) => {
    try {
      await window.navigator.clipboard.writeText(spec);
      setCopyStatus("\u5DF2\u590D\u5236");
    } catch {
      setCopyStatus("\u8BF7\u624B\u52A8\u590D\u5236\u4E0B\u65B9\u5730\u5740");
    }
  };
  return /* @__PURE__ */ React3.createElement("div", { style: { marginBottom: 10 } }, /* @__PURE__ */ React3.createElement("div", { style: row }, /* @__PURE__ */ React3.createElement("h2", { style: { margin: 0, fontSize: 18, fontWeight: 500 } }, "WSL 2 \u5DE5\u4F5C\u533A"), /* @__PURE__ */ React3.createElement("span", { style: { ...muted, marginRight: "auto" }, "aria-label": "\u5F53\u524D\u7248\u672C " + currentVersion }, "v", currentVersion), /* @__PURE__ */ React3.createElement(
    "button",
    {
      type: "button",
      disabled: busy,
      style: { ...button, padding: "4px 10px", opacity: busy ? 0.55 : 1 },
      onClick: () => {
        setCopyStatus("");
        void updates.check();
      }
    },
    "\u68C0\u67E5\u66F4\u65B0"
  )), /* @__PURE__ */ React3.createElement("div", { style: { ...muted, marginTop: 5 } }, (state.phase === "available" || state.phase === "manual") && /* @__PURE__ */ React3.createElement("div", { style: { ...row, margin: "12px 0 5px" } }, /* @__PURE__ */ React3.createElement("div", { role: "status", style: { flex: 1, color: "var(--dsw-alias-label-primary, inherit)", fontSize: 14, fontWeight: 600 } }, "\u53D1\u73B0\u65B0\u7248\u672C v", state.release.version, " \xB7 ", state.release.source), state.phase === "available" ? /* @__PURE__ */ React3.createElement(
    "button",
    {
      type: "button",
      style: { ...button, background: accent, color: "#fff", borderColor: "transparent" },
      onClick: () => void updates.install()
    },
    "\u66F4\u65B0\u81F3 v",
    state.release.version
  ) : /* @__PURE__ */ React3.createElement("button", { type: "button", style: button, onClick: () => void copy(state.release.spec) }, copyStatus || "\u590D\u5236\u5B89\u88C5\u5730\u5740")), /* @__PURE__ */ React3.createElement("div", { style: { ...row, alignItems: "baseline" } }, /* @__PURE__ */ React3.createElement("span", { role: "status" }, state.message), "release" in state && state.release.tags.length > 0 && /* @__PURE__ */ React3.createElement(NotesPanel, { tags: state.release.tags, updates })), state.phase === "manual" && /* @__PURE__ */ React3.createElement("code", { style: {
    display: "block",
    userSelect: "all",
    overflowWrap: "anywhere",
    border,
    borderRadius: 6,
    padding: "4px 8px",
    marginTop: 5
  } }, state.release.spec)));
}
function Settings({ updates }) {
  return /* @__PURE__ */ React3.createElement("section", { style: { fontSize: 13, lineHeight: 1.5, maxWidth: 720 } }, /* @__PURE__ */ React3.createElement(UpdatePanel, { updates }), /* @__PURE__ */ React3.createElement("p", { style: muted }, "\u5728\u4FA7\u680F\u300C\u5DE5\u4F5C\u533A\u300D\u65C1\u70B9\u51FB\u300C\u6DFB\u52A0\u5DE5\u4F5C\u533A\u300D\uFF0C\u9009\u62E9\u300CWSL 2 \u5DE5\u4F5C\u533A\u300D\u540E\u5373\u53EF\u6D4F\u89C8 Linux \u76EE\u5F55\u3002"));
}
var inject = ["slots", "workspaces", "remoteAccess"];
function apply(ctx) {
  ctx.effect(() => bindWorkspaceIcons(ctx.workspaces.list), "dsh-wsl-bridge: workspace icons");
  ctx.remoteAccess.whenAccess("directoryPicker/pick", function* () {
    yield ctx.slots.inject("conversation.hero.workspace", () => ctx.slots.register({ name: "conversation.hero.workspace", priority: -10 }, ConversationPicker));
    for (const name of directoryFlows) {
      yield ctx.slots.inject(name, () => ctx.slots.register({ name, priority: -10 }, DirectoryFlow));
    }
  });
  const updates = createUpdates(() => ctx.get("remote.pluginManager"));
  ctx.effect(() => updates.dispose, "dsh-wsl-bridge: updates");
  ctx.slots.inject("settings.section", () => ctx.slots.register({
    name: "settings.section",
    id: pluginId,
    order: 64,
    label: "WSL 2 \u5DE5\u4F5C\u533A"
  }, () => /* @__PURE__ */ React3.createElement(Settings, { updates })));
  ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
    name: "settings.section.icon",
    id: pluginId
  }, Terminal));
}
return module.exports; } });
