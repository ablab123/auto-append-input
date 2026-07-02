// ============================================================
// Auto Append Input / 自动追加输入
// 每次 AI 回复后，自动在你输入消息的对话框里追加一段可自定义的文本
//
// 说明：本插件完全使用 SillyTavern.getContext() 获取 API，
//       不依赖任何相对路径 import，兼容第三方扩展的任何安装位置。
// ============================================================

// ---- 常量 ----
// 重要：这个文件夹名必须和你安装到 ST 里的文件夹名完全一致
const MODULE_NAME = "auto_append_input";
const MODULE_FOLDER = "third-party/auto-append-input";

// 默认设置（用户可随时在扩展面板里修改）
const defaultSettings = Object.freeze({
    enabled: true,                                  // 是否启用
    appendTextA: "（OOC：请保持剧情节奏，避免替我行动）", // 文本槽 A
    appendTextB: "（OOC：请推动剧情，给出新的冲突或转折）", // 文本槽 B
    activeSlot: "A",                                // 当前使用哪个文本槽："A" | "B"
    position: "append",                             // append=末尾追加 | prepend=开头插入
    separator: "newline",                           // newline=换行 | space=空格 | none=无
    trigger: "ai_reply",                            // ai_reply=仅AI回复后 | any_message=任何消息后
    onlyIfEmpty: false,                             // 仅在输入框为空时才添加
    supportMacros: true,                            // 是否替换 {{char}} {{user}} 等宏
});

// ---- 运行时引用（在 jQuery 初始化时从 getContext 取出）----
let _ctx = null;
let extensionSettings = null;
let saveSettingsDebounced = null;
let renderExtensionTemplateAsync = null;
let eventSource = null;
let event_types = null;

function refreshContext() {
    _ctx = SillyTavern.getContext();
    extensionSettings = _ctx.extensionSettings;
    saveSettingsDebounced = _ctx.saveSettingsDebounced;
    renderExtensionTemplateAsync = _ctx.renderExtensionTemplateAsync;
    eventSource = _ctx.eventSource;
    event_types = _ctx.event_types;
    return _ctx;
}

// ---- 设置读写 ----
function getSettings() {
    if (!extensionSettings[MODULE_NAME]) {
        extensionSettings[MODULE_NAME] = structuredClone(defaultSettings);
    }
    const s = extensionSettings[MODULE_NAME];

    // 兼容旧版本：把单数 appendText 迁移到 appendTextA
    if (Object.hasOwn(s, "appendText") && !Object.hasOwn(s, "appendTextA")) {
        s.appendTextA = s.appendText;
    }
    if (Object.hasOwn(s, "appendText")) {
        delete s.appendText;
    }

    // 补齐缺失字段
    for (const key of Object.keys(defaultSettings)) {
        if (!Object.hasOwn(s, key)) {
            s[key] = defaultSettings[key];
        }
    }
    // activeSlot 只能是 A 或 B
    if (s.activeSlot !== "A" && s.activeSlot !== "B") {
        s.activeSlot = "A";
    }
    return s;
}

// 取当前激活槽位的文本
function getActiveText(settings) {
    return settings.activeSlot === "B" ? settings.appendTextB : settings.appendTextA;
}

// ---- 工具函数 ----
function applyMacros(text) {
    if (!text) return "";
    try {
        const ctx = SillyTavern.getContext();
        if (typeof ctx.substituteParams === "function") {
            return ctx.substituteParams(text);
        }
    } catch (e) {
        console.warn("[auto-append-input] 宏替换失败：", e);
    }
    return text;
}

function getSeparator(separator) {
    switch (separator) {
        case "newline": return "\n";
        case "space":   return " ";
        default:        return "";
    }
}

// ---- 核心：把文本写入输入框 ----
function writeIntoInput(settings) {
    if (!settings.enabled) return;

    const $input = $("#send_textarea");
    if ($input.length === 0) return;

    // 仅在为空时添加
    if (settings.onlyIfEmpty && $input.val().trim() !== "") return;

    // 文本内容（取当前激活槽位，可选宏替换）
    const rawText = getActiveText(settings);
    const textToAdd = settings.supportMacros
        ? applyMacros(rawText)
        : rawText;
    if (!textToAdd) return;

    const currentVal = $input.val();
    const sep = getSeparator(settings.separator);

    let newVal;
    if (settings.position === "prepend") {
        newVal = currentVal ? textToAdd + sep + currentVal : textToAdd;
    } else {
        newVal = currentVal ? currentVal + sep + textToAdd : textToAdd;
    }

    $input.val(newVal);
    // 触发 input 事件，让 ST 内部状态同步
    $input.trigger("input");
    // 自动聚焦并光标移到末尾，方便继续打字
    $input.focus();
    const len = newVal.length;
    if ($input[0].setSelectionRange) {
        $input[0].setSelectionRange(len, len);
    }
}

// ---- 事件判断 ----
function handleMessageReceived(data) {
    try {
        const settings = getSettings();
        if (!settings.enabled) return;

        // 判断这条消息是不是用户自己发的
        let isUser = false;
        const ctx = SillyTavern.getContext();
        if (typeof data === "number") {
            // data 是 chat 数组的 index
            const msg = ctx.chat && ctx.chat[data];
            isUser = !!(msg && msg.is_user);
        } else if (data && typeof data === "object") {
            isUser = !!data.is_user;
        }

        // 如果设置为"仅AI回复后"，则跳过用户消息
        if (settings.trigger === "ai_reply" && isUser) return;

        // 稍延迟执行，确保 ST 内部状态已更新
        setTimeout(() => writeIntoInput(settings), 120);
    } catch (e) {
        console.error("[auto-append-input] handleMessageReceived 出错：", e);
    }
}

// ---- 设置 UI ----
function readSettingsFromUI() {
    const s = getSettings();
    s.enabled       = $("#aai_enabled").prop("checked");
    s.appendTextA   = $("#aai_text_a").val();
    s.appendTextB   = $("#aai_text_b").val();
    s.position      = $("#aai_position").val();
    s.separator     = $("#aai_separator").val();
    s.trigger       = $("#aai_trigger").val();
    s.onlyIfEmpty   = $("#aai_only_if_empty").prop("checked");
    s.supportMacros = $("#aai_support_macros").prop("checked");
    saveSettingsDebounced();
}

// 切换激活的标签（同时更新 DOM 显隐与设置）
function setActiveSlot(slot) {
    const s = getSettings();
    s.activeSlot = slot === "B" ? "B" : "A";
    saveSettingsDebounced();
    syncTabsUI();
}

// 仅同步标签和文本框的显隐状态（不写设置）
function syncTabsUI() {
    const s = getSettings();
    const isB = s.activeSlot === "B";
    $(".aai-tab[data-slot='A']").toggleClass("aai-tab-active", !isB);
    $(".aai-tab[data-slot='B']").toggleClass("aai-tab-active", isB);
    $("#aai_text_a").toggleClass("aai-text-hidden", isB);
    $("#aai_text_b").toggleClass("aai-text-hidden", !isB);
}

function writeSettingsToUI() {
    const s = getSettings();
    $("#aai_enabled").prop("checked", s.enabled);
    $("#aai_text_a").val(s.appendTextA);
    $("#aai_text_b").val(s.appendTextB);
    $("#aai_position").val(s.position);
    $("#aai_separator").val(s.separator);
    $("#aai_trigger").val(s.trigger);
    $("#aai_only_if_empty").prop("checked", s.onlyIfEmpty);
    $("#aai_support_macros").prop("checked", s.supportMacros);
    syncTabsUI();
}

// 兜底：如果模板渲染失败，直接用内联 HTML
function getInlineSettingsHTML() {
    return `
<div class="auto-append-input-settings">
    <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>自动追加输入</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
            <label class="checkbox_label">
                <input type="checkbox" id="aai_enabled" />
                <span>启用（每次回复后自动在输入框追加文本）</span>
            </label>
            <hr>
            <div class="aai-slots-label">
                <span>两段追加文本，点标签切换当前使用哪一段（支持 char / user 等宏变量）</span>
            </div>
            <div class="aai-tabs">
                <div class="aai-tab aai-tab-active" data-slot="A">文本 A</div>
                <div class="aai-tab" data-slot="B">文本 B</div>
            </div>
            <textarea id="aai_text_a" class="text_pole aai-text" rows="3"
                      placeholder="文本 A：在这里输入..."></textarea>
            <textarea id="aai_text_b" class="text_pole aai-text aai-text-hidden" rows="3"
                      placeholder="文本 B：在这里输入..."></textarea>
            <div class="aai-row">
                <div class="aai-col">
                    <label for="aai_position"><span>添加位置</span></label>
                    <select id="aai_position" class="flex1">
                        <option value="append">末尾追加</option>
                        <option value="prepend">开头插入</option>
                    </select>
                </div>
                <div class="aai-col">
                    <label for="aai_separator"><span>分隔符</span></label>
                    <select id="aai_separator" class="flex1">
                        <option value="newline">换行</option>
                        <option value="space">空格</option>
                        <option value="none">无</option>
                    </select>
                </div>
            </div>
            <label for="aai_trigger"><span>触发时机</span></label>
            <select id="aai_trigger" class="flex1">
                <option value="ai_reply">仅 AI 回复后</option>
                <option value="any_message">任何消息后（含自己发的）</option>
            </select>
            <label class="checkbox_label">
                <input type="checkbox" id="aai_only_if_empty" />
                <span>仅在输入框为空时才添加（不覆盖我正在打的字）</span>
            </label>
            <label class="checkbox_label">
                <input type="checkbox" id="aai_support_macros" />
                <span>启用宏替换（把宏变量替换成实际角色名等）</span>
            </label>
            <div class="aai-test-row">
                <input type="button" id="aai_test_btn" class="menu_button" value="立即测试当前文本" />
            </div>
        </div>
    </div>
</div>`;
}

async function initSettingsUI() {
    const s = getSettings();
    let html;

    // 优先用模板文件，失败则用内联 HTML 兜底
    try {
        html = await renderExtensionTemplateAsync(MODULE_FOLDER, "settings", {
            enabled:       s.enabled,
            appendTextA:   s.appendTextA,
            appendTextB:   s.appendTextB,
            activeSlot:    s.activeSlot,
            position:      s.position,
            separator:     s.separator,
            trigger:       s.trigger,
            onlyIfEmpty:   s.onlyIfEmpty,
            supportMacros: s.supportMacros,
        });
        console.log("[auto-append-input] 模板渲染成功");
    } catch (e) {
        console.warn("[auto-append-input] 模板渲染失败，改用内联 HTML：", e);
        html = getInlineSettingsHTML();
    }

    // 找到扩展设置容器，依次尝试两个选择器
    let $container = $("#extensions_settings2");
    if ($container.length === 0) {
        console.warn("[auto-append-input] #extensions_settings2 不存在，尝试 #extensions_settings");
        $container = $("#extensions_settings");
    }
    if ($container.length === 0) {
        console.error("[auto-append-input] 找不到扩展设置容器，设置面板无法显示");
        return;
    }

    $container.append(html);
    console.log("[auto-append-input] 设置面板已加入容器 #" + $container.attr("id"));

    writeSettingsToUI();

    // 绑定事件
    $("#aai_enabled").on("change", readSettingsFromUI);
    $("#aai_text_a").on("input", readSettingsFromUI);
    $("#aai_text_b").on("input", readSettingsFromUI);
    $(".aai-tab").on("click", function () {
        setActiveSlot($(this).data("slot"));
    });
    $("#aai_position").on("change", readSettingsFromUI);
    $("#aai_separator").on("change", readSettingsFromUI);
    $("#aai_trigger").on("change", readSettingsFromUI);
    $("#aai_only_if_empty").on("change", readSettingsFromUI);
    $("#aai_support_macros").on("change", readSettingsFromUI);

    // "立即测试当前文本" 按钮
    $("#aai_test_btn").on("click", () => {
        readSettingsFromUI();
        writeIntoInput(getSettings());
    });
}

// ---- 入口 ----
jQuery(() => {
    try {
        refreshContext();

        if (!eventSource || !event_types) {
            console.error("[auto-append-input] getContext 中缺少 eventSource/event_types，插件无法工作");
            return;
        }

        initSettingsUI();
        eventSource.on(event_types.MESSAGE_RECEIVED, handleMessageReceived);
        console.log("[auto-append-input] 插件已加载");
    } catch (e) {
        console.error("[auto-append-input] 初始化失败：", e);
    }
});
