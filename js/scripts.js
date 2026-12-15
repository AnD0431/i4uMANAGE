const chatBody = document.querySelector(".chat-body");
const scrollToBottomButton = document.querySelector("#chat-scroll-bottom");
const messageInput = document.querySelector(".message-input");
const sendMessageButton = document.querySelector("#send-message");
const fileInput = document.querySelector("#file-input");
const filePreview = document.querySelector("#file-preview");
const fileUploadWrapper = document.querySelector(".file-upload-wrapper");
const fileCancelButton = document.querySelector("#file-cancel");
const chatBotToggle = document.querySelector("#chatbot-toggle");
const closeChatbot = document.querySelector("#close-chatbot");
const quickRepliesBar = document.querySelector("#quick-replies-bar");


// =========================================================
// SARAH SCROLL TO LATEST
// =========================================================

function updateScrollToBottomButton() {

    if (
        !chatBody ||
        !scrollToBottomButton
    ) {
        return;
    }


    const distanceFromBottom =
        chatBody.scrollHeight -
        chatBody.scrollTop -
        chatBody.clientHeight;


    const shouldShow =
        distanceFromBottom > 140;


    scrollToBottomButton
        .classList
        .toggle(
            "show",
            shouldShow
        );

}

if (
    chatBody &&
    scrollToBottomButton
) {

    // User scroll sendiri
    chatBody.addEventListener(
        "scroll",
        updateScrollToBottomButton,
        {
            passive: true
        }
    );


    // Tekan button
    scrollToBottomButton
        .addEventListener(
            "click",
            () => {

                chatBody.scrollTo({
                    top:
                        chatBody.scrollHeight,

                    behavior:
                        "smooth"
                });

            }
        );


    // Detect mesej baru / jawapan berubah
    const chatScrollObserver =
        new MutationObserver(
            () => {

                requestAnimationFrame(
                    updateScrollToBottomButton
                );

            }
        );


    chatScrollObserver.observe(
        chatBody,
        {
            childList: true,
            subtree: true
        }
    );

}

// Progressive display uses the verified response already returned by the API.
// It does not start another AI request or rewrite formatted HTML on every word.
if (chatBody) chatBody.style.overflowAnchor = "none";

function trackSarahReading() {
    let userMoved = false;
    let positioned = false;
    const markUserMove = () => { userMoved = true; };
    const markKeyMove = event => {
        if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) markUserMove();
    };
    for (const event of ["wheel", "touchstart", "pointerdown"]) chatBody.addEventListener(event, markUserMove, { passive: true });
    chatBody.addEventListener("keydown", markKeyMove);
    scrollToBottomButton?.addEventListener("click", markUserMove);
    return {
        showStart(message) {
            if (positioned || userMoved) return;
            positioned = true;
            const top = chatBody.scrollTop + message.getBoundingClientRect().top
                - chatBody.getBoundingClientRect().top - chatBody.clientTop - 12;
            chatBody.scrollTo({ top: Math.max(0, top), behavior: "instant" });
        },
        dispose() {
            for (const event of ["wheel", "touchstart", "pointerdown"]) chatBody.removeEventListener(event, markUserMove);
            chatBody.removeEventListener("keydown", markKeyMove);
            scrollToBottomButton?.removeEventListener("click", markUserMove);
            updateScrollToBottomButton();
        }
    };
}

function sarahWordChunks(text) {
    if (typeof Intl.Segmenter !== "function") return text.match(/\S+\s*|\s+/gu) || [];
    const segments = new Intl.Segmenter(undefined, { granularity: "word" }).segment(text);
    const chunks = [];
    let prefix = "";
    for (const segment of segments) {
        if (segment.isWordLike) { chunks.push(prefix + segment.segment); prefix = ""; }
        else if (chunks.length) chunks[chunks.length - 1] += segment.segment;
        else prefix += segment.segment;
    }
    if (prefix) chunks.push(prefix);
    return chunks;
}

async function revealSarahAnswer(element, message, reading) {
    message.classList.remove("thinking");
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const entries = [];
    let node;
    while ((node = walker.nextNode())) {
        // Verification notices remain visible throughout; don't animate control labels.
        if (!node.data.trim() || node.parentElement?.closest(
            "button, .government-verification, .message-sources, .sarah-rag-sources, .material-symbols-rounded, script, style"
        )) continue;
        entries.push({ node, text: node.data, chunks: sarahWordChunks(node.data) });
    }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || document.hidden) {
        reading.showStart(message);
        return;
    }
    const oldMinHeight = element.style.minHeight;
    const oldBusy = element.getAttribute("aria-busy");
    const style = window.getComputedStyle(element);
    const extras = style.boxSizing === "border-box" ? 0 :
        [style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth]
            .reduce((sum, value) => sum + (parseFloat(value) || 0), 0);
    // Reserve the final height so the start can be positioned immediately and never chased.
    element.style.minHeight = `${Math.max(0, element.getBoundingClientRect().height - extras)}px`;
    element.setAttribute("aria-busy", "true");
    for (const entry of entries) entry.node.data = "";
    reading.showStart(message);
    updateScrollToBottomButton();
    try {
        for (const entry of entries) {
            for (const chunk of entry.chunks) {
                if (document.hidden || element.isConnected === false) return;
                entry.node.appendData(chunk);
                await new Promise(resolve => setTimeout(resolve, 28));
            }
        }
    } finally {
        // Restore exact text, including whitespace, even if the view was closed/removed.
        for (const entry of entries) entry.node.data = entry.text;
        element.style.minHeight = oldMinHeight;
        if (oldBusy === null) element.removeAttribute("aria-busy");
        else element.setAttribute("aria-busy", oldBusy);
        updateScrollToBottomButton();
    }
}

// References are server-selected metadata, never links invented by the model.
function appendSarahRagSources(element, rag) {
    if (!rag || rag.status === 'disabled') return;
    const box = document.createElement('details');
    box.className = 'sarah-sources sarah-rag-sources';
    const summary = document.createElement('summary');
    const sources = Array.isArray(rag.sources) ? rag.sources.slice(0, 8) : [];
    summary.textContent = sources.length
        ? `Rujukan dokumen i4uManage (${sources.length})`
        : rag.status === 'unavailable' ? 'Carian koleksi dokumen tidak tersedia'
        : rag.retrievedCount ? 'Petikan ditemui, tetapi tiada rujukan dipetik dalam jawapan'
        : 'Tiada petikan sepadan dalam indeks dokumen';
    box.appendChild(summary);
    for (const source of sources) {
        let url;
        try { url = new URL(source.url); } catch { continue; }
        if (url.protocol !== 'https:' || url.username || url.password) continue;
        if (!/^R[1-8]$/.test(source.citation)) continue;
        const link = document.createElement('a');
        const unit = {page: 'halaman', slide: 'slaid', section: 'bahagian'}[source.unit] || 'bahagian';
        const location = Number.isInteger(source.start) ? ` — ${unit} ${source.start}` : '';
        if (source.unit === 'page' && Number.isInteger(source.start)) url.hash = `page=${source.start}`;
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = `[${source.citation}] ${source.title}${location}`;
        link.style.display = 'block';
        box.appendChild(link);
        globalThis.SarahDocumentVersions?.appendSource(box, source);
    }
    const note = document.createElement('p');
    note.textContent = 'Rujukan petikan dokumen. Status kuat kuasa semasa perlu disemak dengan sumber rasmi.';
    box.appendChild(note);
    element.appendChild(box);
}

// API setup
// FIXED: API_KEY dan panggilan terus ke Google DIBUANG dari sini — key tak
// boleh duduk dalam kod client-side sebab sesiapa boleh nampak dalam DevTools.
// Sekarang browser panggil endpoint proxy sendiri ("/api/gemini"), dan proxy
// tu (di server/Vercel) yang simpan key sebenar & forward request ke Google.
// Rujuk fail api/gemini.js untuk kod proxy tersebut.
const API_URL = "/api/gemini";
const DOCUMENT_SEARCH_API = "/api/search-document";
const AKD_INDEX_API = "/api/akd-index";
const AKD_SELECTOR_API = "/api/akd-selector";

// =========================================================
// SARAH AKD MODE
// =========================================================

// Routing uses a separate interpretation; the original message stays in the chat/API.
function normalizeSarahQuery(message) {
    return globalThis.SarahGovernmentSources?.normalizeForRouting(message)
        ?? String(message || "").toLowerCase().trim();
}

function isAkdQuery(message = "") {
    return globalThis.SarahGovernmentSources.isAkdQuery(message);
}

// =========================================================
// AKD AUTO INDEX SYNC
// =========================================================

async function syncAkdIndexSilently() {

    const storageKey =
        "i4umanage_akd_sync";


    try {

        const previous =
            Number(
                sessionStorage.getItem(
                    storageKey
                ) || 0
            );


        const now =
            Date.now();


        // Jangan sync terlalu kerap dalam
        // browser session yang sama.
        const TEN_MINUTES =
            10 * 60 * 1000;


        if (
            previous &&
            now - previous <
                TEN_MINUTES
        ) {

            return;
        }


        const response =
            await fetch(
                AKD_INDEX_API,
                {
                    method:
                        "POST",

                    cache:
                        "no-store"
                }
            );


        if (!response.ok) {

            console.warn(
                "AKD background sync failed:",
                response.status
            );

            return;
        }


        const data =
            await response.json();


        if (!data.success) {

            console.warn(
                "AKD background sync:",
                data
            );

            return;
        }


        sessionStorage.setItem(
            storageKey,
            String(now)
        );


        console.log(
            "AKD Auto Index:",
            {
                total:
                    data.totalDocuments,

                indexedNow:
                    data.indexedNow
            }
        );


    } catch (error) {

        console.warn(
            "AKD Auto Index unavailable:",
            error
        );

    }

}

// =========================================================
// SARAH AKD AI SELECTOR
// =========================================================

async function getAkdSelectionForSarah(message = "") {
    // Choose documents server-side only after the user requests AKD explicitly.
    // Do not run every general question through the AKD selector.
    return {mode: isAkdQuery(message), selectedIds: []};
}


// Jalankan selepas page siap.
// Tidak block UI Sarah.

if (
    document.readyState ===
    "loading"
) {

    document.addEventListener(
        "DOMContentLoaded",
        () => {
            syncAkdIndexSilently();
        },
        {
            once: true
        }
    );

} else {

    syncAkdIndexSilently();

}

const userData = {
    message: null,
    file: {
        data: null,
        mime_type: null,
        name: null
    }
}

const chatHistory = [];
const initialInputHeight = messageInput.scrollHeight;

/* =========================================================
   SARAH DOCUMENT SEARCH
   Carian dokumen sebenar daripada i4uManage / Google Drive.
   Carian ini TIDAK menggunakan Gemini.
   ========================================================= */

// Detect sama ada pengguna memang nak cari dokumen i4uManage
function isDocumentSearchIntent(message) {
    if (globalThis.SarahUniversalCore) return globalThis.SarahUniversalCore.isIntent(message);

    const text = normalizeSarahQuery(message);

    const searchWords = [
        "cari",
        "carikan",
        "find",
        "search"
    ];

    const documentWords = [
        "dokumen",
        "kertas kerja",
        "slide",
        "slaid",
        "kursus",
        "fail",
        "file",
        "ppt",
        "pptx",
        "pdf",
        "docx"
    ];

    const hasSearchIntent =
        searchWords.some(word =>
            text.includes(word)
        );

    const hasDocumentContext =
        documentWords.some(word =>
            text.includes(word)
        );

    return hasSearchIntent && hasDocumentContext;
}


// Bersihkan ayat user menjadi keyword search
function parseDocumentSearchRequest(message) {

    let text =
        normalizeSarahQuery(message);


    let type = null;
    let category = null;
    let year = null;


    // =====================================
    // TYPE
    // =====================================

    if (
        /\bkertas\s*kerja\b/i.test(text)
    ) {

        type =
            "kertas-kerja";

    } else if (
        /\b(slide|slaid)\b/i.test(text)
    ) {

        type =
            "slide-kursus";
    }


    // =====================================
    // YEAR
    // =====================================

    const yearMatch =
        text.match(
            /\b(20\d{2})\b/
        );


    if (yearMatch) {

        year =
            Number(
                yearMatch[1]
            );
    }


    // =====================================
    // CATEGORY
    // =====================================

    const categoryPatterns = [

        {
            slug:
                "teknologi-maklumat",

            patterns: [
                "teknologi maklumat",
                "ict"
            ]
        },

        {
            slug:
                "psikologi-kaunseling",

            patterns: [
                "psikologi dan kaunseling",
                "psikologi & kaunseling",
                "psikologi",
                "kaunseling"
            ]
        },

        {
            slug:
                "sumber-manusia",

            patterns: [
                "sumber manusia",
                "human resource"
            ]
        },

        {
            slug:
                "perolehan-aset",

            patterns: [
                "perolehan dan aset",
                "perolehan & aset",
                "perolehan",
                "aset"
            ]
        },

        {
            slug:
                "pembangunan",

            patterns: [
                "pembangunan"
            ]
        },

        {
            slug:
                "latihan",

            patterns: [
                "latihan"
            ]
        },

        {
            slug:
                "pentadbiran",

            patterns: [
                "pentadbiran"
            ]
        },

        {
            slug:
                "kewangan",

            patterns: [
                "kewangan"
            ]
        }

    ];


    for (
        const item
        of categoryPatterns
    ) {

        const found =
            item.patterns.find(
                pattern =>
                    text.includes(pattern)
            );


        if (found) {

            category =
                item.slug;

            break;
        }
    }


    // =====================================
    // CLEAN SEARCH QUERY
    // =====================================

    let query =
        text;


    const phrasesToRemove = [

        "tolong carikan saya",
        "tolong carikan",
        "tolong cari",

        "boleh carikan saya",
        "boleh carikan",
        "boleh cari",

        "saya nak cari",
        "saya mahu cari",
        "aku nak cari",

        "carikan saya",

        "cari dokumen",
        "cari fail",
        "cari file",

        "carikan",
        "cari",

        "find",
        "search",

        "kertas kerja",

        "slide kursus",
        "slaid kursus",

        "slide",
        "slaid",

        "dokumen"
    ];


    phrasesToRemove.forEach(
        phrase => {

            query =
                query.replace(
                    phrase,
                    " "
                );

        }
    );


    // Buang category daripada keyword
    categoryPatterns.forEach(
        item => {

            item.patterns.forEach(
                pattern => {

                    query =
                        query.replace(
                            pattern,
                            " "
                        );

                }
            );

        }
    );


    // Buang tahun
    query =
        query.replace(
            /\b20\d{2}\b/g,
            " "
        );


    query =
        query
            .replace(/\s+/g, " ")
            .trim();


    return {

        query:
            query,

        type:
            type,

        category:
            category,

        year:
            year

    };
}


// Label jenis dokumen
function getDocumentTypeLabel(type) {

    if (type === "kertas-kerja") {
        return "Kertas Kerja";
    }

    if (type === "slide-kursus") {
        return "Slide Kursus";
    }

    return "Dokumen";
}


// Icon berdasarkan MIME type
function getDocumentResultIcon(mimeType = "") {

    const mime = mimeType.toLowerCase();

    if (mime.includes("pdf")) {
        return "fa-solid fa-file-pdf";
    }

    if (
        mime.includes("presentation") ||
        mime.includes("powerpoint")
    ) {
        return "fa-solid fa-file-powerpoint";
    }

    if (
        mime.includes("spreadsheet") ||
        mime.includes("excel")
    ) {
        return "fa-solid fa-file-excel";
    }

    if (
        mime.includes("document") ||
        mime.includes("word")
    ) {
        return "fa-solid fa-file-word";
    }

    if (mime.includes("image")) {
        return "fa-solid fa-file-image";
    }

    return "fa-solid fa-file-lines";
}


// Papar result carian di dalam bubble Sarah
function renderDocumentSearchResults(
    messageElement,
    data
) {

    messageElement.innerHTML =
        "";

    messageElement.style.color =
        "";


    // ========================================
    // NO RESULT
    // ========================================

    if (
        !Array.isArray(
            data.results
        ) ||
        data.results.length === 0
    ) {

        const noResult =
            document.createElement(
                "p"
            );


        noResult.textContent =
            `Saya tidak menemui dokumen yang sepadan dengan "${data.query}".`;


        messageElement.appendChild(
            noResult
        );


        return;

    }


    // ========================================
    // INTRO
    // ========================================

    const intro =
        document.createElement(
            "p"
        );


    intro.textContent =
        `Saya menemui ${data.count} dokumen berkaitan "${data.query}".`;


    messageElement.appendChild(
        intro
    );


    // ========================================
    // RESULT CONTAINER
    // ========================================

    const resultsContainer =
        document.createElement(
            "div"
        );


    resultsContainer.className =
        "sarah-document-results";


    // ========================================
    // DOCUMENT CARDS
    // ========================================

    data.results.forEach(
        item => {

            const card =
                document.createElement(
                    "div"
                );


            card.className =
                "sarah-document-card";


            // ICON

            const icon =
                document.createElement(
                    "div"
                );


            icon.className =
                "sarah-document-icon";


            const iconElement =
                document.createElement(
                    "i"
                );


            iconElement.className =
                getDocumentResultIcon(
                    item.mimeType
                );


            icon.appendChild(
                iconElement
            );


            // CONTENT

            const content =
                document.createElement(
                    "div"
                );


            content.className =
                "sarah-document-content";


            const name =
                document.createElement(
                    "strong"
                );


            name.textContent =
                item.name ||
                "Dokumen";


            // META

            const meta =
                document.createElement(
                    "small"
                );


            const metaParts =
                [
                    getDocumentTypeLabel(
                        item.type
                    ),

                    item.categoryName,

                    item.year
                ]
                .filter(Boolean);


            meta.textContent =
                metaParts.join(
                    " • "
                );


            content.appendChild(
                name
            );


            content.appendChild(
                meta
            );


            // OPEN BUTTON

            const openButton =
                document.createElement(
                    "a"
                );


            openButton.className =
                "sarah-document-open";


            openButton.href =
                item.url ||
                "#";


            openButton.target =
                "_blank";


            openButton.rel =
                "noopener noreferrer";


            openButton.setAttribute(
                "aria-label",
                `Buka ${item.name || "dokumen"}`
            );


            openButton.innerHTML = `
                <span>Buka</span>
                <i class="fa-solid fa-arrow-up-right-from-square"></i>
            `;


            if (!item.url) {

                openButton.removeAttribute(
                    "target"
                );


                openButton.setAttribute(
                    "aria-disabled",
                    "true"
                );


                openButton.addEventListener(
                    "click",
                    event =>
                        event.preventDefault()
                );

            }


            // APPEND

            card.appendChild(
                icon
            );


            card.appendChild(
                content
            );


            card.appendChild(
                openButton
            );


            resultsContainer.appendChild(
                card
            );

        }
    );


    messageElement.appendChild(
        resultsContainer
    );

}


// Main function carian dokumen Sarah
async function searchDocumentsForSarah(
    userMessage,
    incomingMessageDiv
) {

    const messageElement =
        incomingMessageDiv.querySelector(
            ".message-text"
        );

    const reading = trackSarahReading();
    let filters;
    try {
        let query = userMessage;
        filters = globalThis.SarahUniversalCore.parse({q: query});
        // A bare "bagi link" may refer to one agency already named by the user.
        // Only send a catalogue name, never the earlier chat text.
        if (filters.portalTopic === "") {
            const previous = chatHistory.findLast(entry => entry.role === "user")?.parts?.[0]?.text;
            const agencies = previous && globalThis.SarahGovernmentSources?.findSources(previous);
            if (agencies?.length === 1) query = "Portal rasmi " + agencies[0].name;
        }
        const data = await globalThis.SarahUniversalSearch.search({q: query});
        globalThis.SarahUniversalSearch.renderInto(messageElement, data);
        const refine = document.createElement("button");
        refine.type = "button";
        refine.textContent = "Tapis / lihat semua hasil";
        refine.addEventListener("click", () => globalThis.SarahUniversalSearch.open(query));
        messageElement.appendChild(refine);

        await revealSarahAnswer(messageElement, incomingMessageDiv, reading);

        addSarahCopyButton(
            incomingMessageDiv
        );


        // =====================================
        // CHAT HISTORY
        // =====================================

        const results =
            Array.isArray(data.results)
                ? data.results
                : [];


        chatHistory.push({
            role: "user",
            parts: [{
                text: userMessage
            }]
        });


        const historySummary = data.filters.type === "portal"
            ? (data.note || (results.length
                ? `Pautan rasmi dipaparkan untuk "${data.query}": ${results.map(item => item.title).join(", ")}.`
                : "Tiada pautan rasmi yang dapat disahkan."))
            : results.length > 0
                ?
                `Carian dokumen "${data.query}" menemui ${data.total} hasil. Paparan semasa merangkumi ${results
                    .map(item => item.title)
                    .join(", ")}.`
                :
                data.sources.catalog === "ready"
                    ? `Carian dokumen "${data.query}" tidak menemui padanan dalam sumber yang disemak.`
                    : `Carian dokumen "${data.query}" tidak lengkap kerana katalog tidak dapat disemak sepenuhnya.`;


        chatHistory.push({
            role: "model",
            parts: [{
                text: historySummary
            }]
        });


    } catch (error) {

        console.error(
            "Sarah document search error:",
            error
        );

        messageElement.textContent =
            error.message || "Carian belum dapat diselesaikan. Sila cuba semula.";

        if (filters?.type === "portal") {
            messageElement.textContent = "Carian portal kerajaan belum dapat dicapai. Cuba semula sebentar lagi.";
        } else if (filters?.libraryOnly) {
            messageElement.textContent = "Sarah belum dapat menghubungi carian dokumen. Cuba semula atau buka koleksi di bawah.";
            globalThis.SarahUniversalSearch.collectionLinks(messageElement, filters);
        }


    } finally {

        // reset attachment supaya tak terbawa
        // ke mesej seterusnya
        userData.file = {
            data: null,
            mime_type: null
        };

        fileUploadWrapper.classList.remove(
            "file-uploaded"
        );


        incomingMessageDiv.classList.remove(
            "thinking"
        );


        reading.showStart(incomingMessageDiv);
        reading.dispose();


        messageInput.disabled = false;
        sendMessageButton.disabled = false;


    }
}

// Create message element with dynamic classes and return it
const createMessageElement = (
    content,
    ...classes
) => {

    const div =
        document.createElement(
            "div"
        );

    div.classList.add(
        "message",
        "message-enter",
        ...classes
    );

    div.innerHTML =
        content;


    // Buang class selepas animation siap
    // supaya transform lain tak terganggu
    div.addEventListener(
        "animationend",
        () => {

            div.classList.remove(
                "message-enter"
            );

        },
        {
            once: true
        }
    );


    return div;
};

// =========================================================
// SARAH COPY RESPONSE
// =========================================================

async function copySarahText(
    text
) {

    if (!text) {
        return false;
    }


    try {

        // Browser moden / HTTPS
        if (
            navigator.clipboard &&
            window.isSecureContext
        ) {

            await navigator.clipboard.writeText(
                text
            );

            return true;
        }


        // ========================================
        // FALLBACK
        // ========================================

        const textarea =
            document.createElement(
                "textarea"
            );


        textarea.value =
            text;


        textarea.style.position =
            "fixed";

        textarea.style.opacity =
            "0";

        textarea.style.pointerEvents =
            "none";


        document.body.appendChild(
            textarea
        );


        textarea.focus();
        textarea.select();


        const success =
            document.execCommand(
                "copy"
            );


        textarea.remove();


        return success;


    } catch (error) {

        console.error(
            "Sarah copy error:",
            error
        );

        return false;
    }

}


// =========================================================
// ADD COPY BUTTON TO SARAH MESSAGE
// =========================================================

function addSarahCopyButton(
    messageDiv
) {

    if (!messageDiv) {
        return;
    }


    // Hanya bot message
    if (
        !messageDiv.classList.contains(
            "bot-message"
        )
    ) {
        return;
    }


    // Jangan letak pada thinking bubble
    if (
        messageDiv.classList.contains(
            "thinking"
        )
    ) {
        return;
    }


    const messageElement =
        messageDiv.querySelector(
            ".message-text"
        );


    if (!messageElement) {
        return;
    }


    // Elak duplicate
    if (
        messageElement.querySelector(
            ".message-copy-bar"
        )
    ) {
        return;
    }


    const copyBar =
        document.createElement(
            "div"
        );


    copyBar.className =
        "message-copy-bar";


    const copyButton =
        document.createElement(
            "button"
        );


    copyButton.type =
        "button";


    copyButton.className =
        "sarah-copy-btn";


    copyButton.title =
        "Salin jawapan";


    copyButton.innerHTML = `
        <span class="material-symbols-rounded">
            content_copy
        </span>

        <span class="copy-label">
            Salin
        </span>
    `;


    copyButton.addEventListener(
        "click",
        async event => {

            event.stopPropagation();


            // Clone supaya tulisan "Salin"
            // sendiri tidak termasuk
            const clone =
                messageElement.cloneNode(
                    true
                );


            clone
                .querySelectorAll(
                    ".message-copy-bar"
                )
                .forEach(
                    element =>
                        element.remove()
                );


            const textToCopy =
                clone.innerText
                    .trim();


            if (!textToCopy) {
                return;
            }


            const success =
                await copySarahText(
                    textToCopy
                );


            if (!success) {
                return;
            }


            copyButton.classList.add(
                "copied"
            );


            copyButton.innerHTML = `
                <span class="material-symbols-rounded">
                    check
                </span>

                <span class="copy-label">
                    Disalin
                </span>
            `;


            setTimeout(
                () => {

                    copyButton
                        .classList
                        .remove(
                            "copied"
                        );


                    copyButton.innerHTML = `
                        <span class="material-symbols-rounded">
                            content_copy
                        </span>

                        <span class="copy-label">
                            Salin
                        </span>
                    `;

                },
                1800
            );

        }
    );


    copyBar.appendChild(
        copyButton
    );


    messageElement.appendChild(
        copyBar
    );

}

/* =========================================================
   QUICK REPLIES
   Senarai butang jawapan pantas yang dipaparkan dalam chat.
   Tambah/ubah entri di sini untuk tambah quick reply baru.
   ========================================================= */
const QUICK_REPLIES = [
    {label: "Versi Dokumen", icon: "history", action: "document-versions"},
    { label: "Analisis Dokumen", icon: "find_in_page", action: "document-analyzer", message: "Saya mahu analisis dokumen." },

    {
        icon: "auto_awesome",
        label: "Apa awak boleh bantu?",
        message:
            "Apa awak boleh bantu saya buat di sini?",

        staticReply: `Saya sedia membantu anda memudahkan pelbagai urusan pentadbiran, pengurusan dokumen, dan tugasan harian anda di sini.<br><br>
        Antara perkara yang boleh saya bantu termasuklah:<br><br>

1. Penyediaan Kertas Kerja & Kertas Cadangan: Saya boleh merangka kertas kerja rasmi yang lengkap untuk program, kursus, atau latihan (termasuk mengikut format rasmi JKNT) yang sedia untuk anda muat turun.<br><br>
2. Penulisan Surat Rasmi & Memo: Membantu mendraf surat rasmi kerajaan, surat permohonan, surat jemputan, atau memo dalaman dengan format dan laras bahasa yang betul.<br><br>
3. Penyediaan Laporan: Merangka laporan program, laporan aktiviti, atau ringkasan eksekutif berdasarkan maklumat yang anda berikan.<br><br>
4. Semakan & Suntingan: Membantu menyemak ejaan, tatabahasa, atau memperkemas struktur ayat dokumen sedia ada supaya kelihatan lebih profesional.<br><br>

Format dokumen yang dihasilkan juga boleh disediakan untuk dimuat turun secara terus sebagai fail dokumen (.docx atau .pdf) bagi memudahkan kerja anda.<br><br>

Ada sebarang dokumen atau tugasan yang ingin saya bantu sediakan sekarang? Sila beritahu saya!`
    },

    {
        icon: "description",
        label: "Kertas Kerja 2.0",
        action: "paper-generator",
        message:
            "Saya nak jana kertas kerja untuk satu program/latihan."
    },

    {
        icon: "search",
        label: "Universal Smart Search",
        action: "universal-search"
    },

    {
        icon: "support_agent",
        label: "Hubungi JKNT",
        message:
            "Siapa saya patut berhubung?",

        // staticReply sedia ada
        staticReply: `Berikut maklumat perhubungan JKNT:<br><br>
            📞 <a href="tel:+6096222866">+609 622 2866</a><br>
            ✉️ <a href="mailto:jknt@moh.gov.my">jknt@moh.gov.my</a>`
    }

];

// Papar mesej user + jawapan TETAP terus dalam chat, tanpa panggil API Gemini.
// Guna untuk quick reply yang jawapannya sentiasa sama (cth: maklumat hubungi).
const sendStaticReply = (userText, replyHtml) => {
    if (messageInput.disabled) return;

    messageInput.disabled = true;
    sendMessageButton.disabled = true;
    const reading = trackSarahReading();

    // Papar mesej user macam biasa
    const outgoingMessageDiv = createMessageElement(`<div class="message-text"></div>`, "user-message");
    outgoingMessageDiv.querySelector(".message-text").textContent = userText;
    chatBody.appendChild(outgoingMessageDiv);
    chatBody.scrollTo({ top: chatBody.scrollHeight, behavior: "smooth" });

    // Lepas delay singkat (rasa lebih natural), papar jawapan bot terus — tiada "thinking dots"
    setTimeout(async () => {
        let incomingMessageDiv;
        try {
        const botMessageContent = `<div class="chatbot-avatar">
                <img src="image/sarah.png" alt="Chatbot-logo" class="Chatbot-logo">
            </div>
            <div class="message-text">${replyHtml}</div>`;
        incomingMessageDiv = createMessageElement(botMessageContent, "bot-message");
        chatBody.appendChild(incomingMessageDiv);
        await revealSarahAnswer(incomingMessageDiv.querySelector(".message-text"), incomingMessageDiv, reading);
        addSarahCopyButton(incomingMessageDiv);

        // Simpan dalam chatHistory (versi teks tanpa tag HTML) supaya Sarah "ingat"
        // konteks ni kalau user sambung bertanya lepas ni
        chatHistory.push({ role: "user", parts: [{ text: userText }] });
        chatHistory.push({ role: "model", parts: [{ text: replyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() }] });
        } catch (error) {
            console.error("SARAH_DISPLAY_ERROR", { phase: "static-reply" });
            if (incomingMessageDiv) incomingMessageDiv.querySelector(".message-text").innerHTML = replyHtml;
        } finally {
            reading.dispose();
            messageInput.disabled = false;
            sendMessageButton.disabled = false;
        }
    }, 400);
}

// Papar quick replies dalam bar tetap (#quick-replies-bar), di atas kotak input.
// Bar ni kekal dipaparkan — TIDAK hilang bila diklik atau bila user hantar mesej sendiri.
const showQuickReplies = () => {
    quickRepliesBar.innerHTML = ""; // clear dulu, elak duplicate

    QUICK_REPLIES.forEach(item => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.classList.add("quick-reply-btn");
        btn.innerHTML = `
    <span class="material-symbols-rounded quick-reply-icon">
        ${item.icon || "chat"}
    </span>

    <span>
        ${item.label}
    </span>
`;
        btn.addEventListener("click", () => {
            if (item.action === "universal-search" && globalThis.SarahUniversalSearch) {
                globalThis.SarahUniversalSearch.open();
                return;
            }
            if (item.action === "document-versions" && globalThis.SarahDocumentVersions) { globalThis.SarahDocumentVersions.open(); return; }
            if (item.action === "document-analyzer" && globalThis.SarahDocumentAnalyzer) {
                globalThis.SarahDocumentAnalyzer.open();
                return;
            }
            if (item.action === "paper-generator" && globalThis.SarahPaperGenerator) {
                globalThis.SarahPaperGenerator.open();
                return;
            }

    // ========================================
    // CARI DOKUMEN
    // ========================================

    if (
        item.action ===
        "document-search"
    ) {

        messageInput.value =
            "Cari dokumen ";


        messageInput.focus();


        const cursorPosition =
            messageInput.value.length;


        messageInput.setSelectionRange(
            cursorPosition,
            cursorPosition
        );


        messageInput.dispatchEvent(
            new Event(
                "input",
                {
                    bubbles: true
                }
            )
        );


        return;

    }


    // ========================================
    // STATIC REPLY
    // ========================================

    if (item.staticReply) {

        sendStaticReply(
            item.message,
            item.staticReply
        );

        return;

    }


    // ========================================
    // NORMAL QUICK REPLY
    // ========================================

    if (item.message) {

        sendUserMessage(
            item.message
        );

    }

});
        quickRepliesBar.appendChild(btn);
    });
}

/*DOWNLOAD KERTAS KERJA — DOCX & PDF*/

// Marker yang diminta dari Gemini untuk asingkan kandungan dokumen dari penerangan bot
const DOC_MARKER_START = "===MULA_DOKUMEN===";
const DOC_MARKER_END = "===TAMAT_DOKUMEN===";

// Keluarkan kandungan dokumen sebenar sahaja (antara marker), tanpa penerangan bot.
// Pulangkan null kalau marker tak dijumpai (fallback ke teks penuh).
function extractDocumentBody(text) {
    const startIdx = text.indexOf(DOC_MARKER_START);
    const endIdx = text.indexOf(DOC_MARKER_END);
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return null;
    return text.substring(startIdx + DOC_MARKER_START.length, endIdx).trim();
}

// Ambil ayat bot SEBELUM dan SELEPAS marker sahaja (bukan kandungan dokumen).
// Ini untuk dipaparkan dalam chat — kandungan sebenar disimpan untuk fail download je.
function getTextOutsideMarkers(text) {
    const startIdx = text.indexOf(DOC_MARKER_START);
    const endIdx = text.indexOf(DOC_MARKER_END);
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return null;

    const before = text.substring(0, startIdx).trim();
    const after = text.substring(endIdx + DOC_MARKER_END.length).trim();
    const combined = [before, after].filter(Boolean).join("\n\n");

    // Kalau bot tak tulis apa-apa penerangan langsung, bagi mesej default
    return combined || "Dokumen anda sudah sedia. Sila klik butang di bawah untuk muat turun.";
}

// Tukar teks bot (dengan baris baru) kepada fail .docx dan download
async function downloadAsDocx(text, filename = "kertas-kerja") {
    const { Document, Packer, Paragraph, TextRun } = docx;

    const paragraphs = text.split("\n").map(line =>
        new Paragraph({
            children: [new TextRun(line)]
        })
    );

    const doc = new Document({
        sections: [{
            properties: {},
            children: paragraphs
        }]
    });

    const blob = await Packer.toBlob(doc);
    triggerDownload(blob, `${filename}.docx`);
}

// Tukar teks bot kepada fail .pdf dan download
function downloadAsPdf(text, filename = "kertas-kerja") {
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: "pt", format: "a4" });

    const margin = 40;
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const usableWidth = pageWidth - margin * 2;
    const lineHeight = 16;

    pdf.setFontSize(11);

    const rawLines = text.split("\n");
    let y = margin;

    rawLines.forEach(rawLine => {
        const wrapped = pdf.splitTextToSize(rawLine || " ", usableWidth);
        wrapped.forEach(line => {
            if (y > pageHeight - margin) {
                pdf.addPage();
                y = margin;
            }
            pdf.text(line, margin, y);
            y += lineHeight;
        });
    });

    pdf.save(`${filename}.pdf`);
}

// Helper: trigger browser download dari Blob
function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

// Semak dalam prompt pengguna sama ada dia mintak .docx atau .pdf
function detectRequestedFormats(message) {
    const text = (message || "").toLowerCase();
    return {
        docx: /\.docx\b|\bdocx\b|\bword\b/.test(text),
        pdf: /\.pdf\b|\bpdf\b/.test(text)
    };
}

// FIXED (ditambah): tukar teks Markdown (jadual, senarai bullet, baris
// kosong) kepada HTML sebenar untuk paparan dalam chat bubble — sebelum
// ni simbol Markdown (|, -, *) terus terpapar mentah sebab guna innerText.
function markdownToChatHtml(text) {

    // ========================================
    // ESCAPE HTML
    // ========================================

    const escapeHtml = (value) =>
        String(value || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");


    // ========================================
    // INLINE MARKDOWN
    // **bold**
    // *italic*
    // `code`
    // ========================================

    const formatInline = (value) => {

        let result = value;

// ========================================
// ALLOW SAFE LINE BREAKS FROM AI
// <br>, <br/>, <br />
// HTML lain kekal escaped untuk keselamatan.
// ========================================

result = result.replace(
    /&lt;br\s*\/?&gt;/gi,
    "<br>"
);


        // Inline code
        result = result.replace(
            /`([^`]+)`/g,
            "<code>$1</code>"
        );


        // Bold
        result = result.replace(
            /\*\*([^*]+)\*\*/g,
            "<strong>$1</strong>"
        );


        result = result.replace(
            /__([^_]+)__/g,
            "<strong>$1</strong>"
        );


        // Italic
        result = result.replace(
            /(^|[^*])\*([^*\n]+)\*(?!\*)/g,
            "$1<em>$2</em>"
        );


        return result;
    };

    // ========================================
// NORMALIZE AI MATH / LATEX
// Tukar formula AI kepada teks biasa
// ========================================

const normalizeSarahText = (value) => {

    let result =
        String(value || "");


    // Block math: $$ ... $$
    result = result.replace(
        /\$\$([\s\S]*?)\$\$/g,
        "$1"
    );


    // Inline math: $ ... $
    result = result.replace(
        /\$([^$\n]+)\$/g,
        "$1"
    );


    // \text{}, \mathbf{}, \mathrm{}
    for (
        let i = 0;
        i < 3;
        i++
    ) {

        result = result.replace(
            /\\(?:text|mathbf|mathrm)\{([^{}]*)\}/g,
            "$1"
        );

    }


    // \frac{a}{b}
    for (
        let i = 0;
        i < 3;
        i++
    ) {

        result = result.replace(
            /\\frac\{([^{}]*)\}\{([^{}]*)\}/g,
            "($1 / $2)"
        );

    }


    result = result

        .replace(
            /\\times/g,
            "×"
        )

        .replace(
            /\\cdot/g,
            "×"
        )

        .replace(
            /\\div/g,
            "÷"
        )

        .replace(
            /\\approx/g,
            "≈"
        )

        .replace(
            /\\left/g,
            ""
        )

        .replace(
            /\\right/g,
            ""
        )

        .replace(
            /\\\[/g,
            ""
        )

        .replace(
            /\\\]/g,
            ""
        )

        .replace(
            /\\\(/g,
            ""
        )

        .replace(
            /\\\)/g,
            ""
        );


    return result;
};


    const lines =
    escapeHtml(
        normalizeSarahText(text)
    )
        .split("\n");


    let html = "";

    let tableRows = [];

    let inTable = false;

    let inList = false;

    let listType = null;


    // ========================================
    // TABLE HELPERS
    // ========================================

    const getTableCells = (row) => {

        return row
            .split("|")
            .map(cell => cell.trim())
            .filter(
                (cell, index, array) =>
                    !(
                        index === 0 &&
                        cell === ""
                    ) &&
                    !(
                        index ===
                            array.length - 1 &&
                        cell === ""
                    )
            );
    };


    const isSeparatorRow = (cells) => {

        return (
            cells.length > 0 &&
            cells.every(
                cell =>
                    /^:?-{2,}:?$/.test(
                        cell.trim()
                    )
            )
        );
    };


    const flushTable = () => {

        if (
            tableRows.length === 0
        ) {
            return;
        }


        html +=
            '<div class="md-table-wrap">';

        html +=
            '<table class="md-table">';


        let rowIndex = 0;


        tableRows.forEach(row => {

            const cells =
                getTableCells(row);


            // Skip Markdown table separator:
            // | --- | --- |
            if (
                isSeparatorRow(cells)
            ) {
                return;
            }


            const tag =
                rowIndex === 0
                    ? "th"
                    : "td";


            html +=
                "<tr>" +
                cells
                    .map(
                        cell =>
                            `<${tag}>${formatInline(cell)}</${tag}>`
                    )
                    .join("") +
                "</tr>";


            rowIndex++;
        });


        html +=
            "</table>";

        html +=
            "</div>";


        tableRows = [];

        inTable = false;
    };


    // ========================================
    // LIST HELPERS
    // ========================================

    const closeList = () => {

        if (!inList) {
            return;
        }


        html +=
            listType === "ol"
                ? "</ol>"
                : "</ul>";


        inList = false;

        listType = null;
    };


    const openList = (type) => {

        if (
            inList &&
            listType === type
        ) {
            return;
        }


        if (inList) {
            closeList();
        }


        listType = type;

        inList = true;


        html +=
            type === "ol"
                ? "<ol>"
                : "<ul>";
    };


    // ========================================
    // PROCESS EACH LINE
    // ========================================

    lines.forEach(rawLine => {

        const line =
            rawLine.trim();


        // ====================================
        // TABLE
        // ====================================

        if (
            line.startsWith("|")
        ) {

            if (inList) {
                closeList();
            }


            inTable = true;

            tableRows.push(line);

            return;
        }


        if (inTable) {
            flushTable();
        }


        // ====================================
        // EMPTY LINE
        // ====================================

        if (line === "") {

            if (inList) {
                closeList();
            }

            return;
        }


        // ====================================
        // HORIZONTAL RULE
        // --- / *** / ___
        // ====================================

        if (
            /^(-{3,}|\*{3,}|_{3,})$/.test(
                line
            )
        ) {

            if (inList) {
                closeList();
            }


            html +=
                '<hr class="md-divider">';

            return;
        }


        // ====================================
        // HEADINGS
        // ====================================

        if (
            /^###\s+/.test(line)
        ) {

            if (inList) {
                closeList();
            }


            html +=
                `<h4 class="md-heading md-heading-3">${formatInline(
                    line.replace(
                        /^###\s+/,
                        ""
                    )
                )}</h4>`;

            return;
        }


        if (
            /^##\s+/.test(line)
        ) {

            if (inList) {
                closeList();
            }


            html +=
                `<h3 class="md-heading md-heading-2">${formatInline(
                    line.replace(
                        /^##\s+/,
                        ""
                    )
                )}</h3>`;

            return;
        }


        if (
            /^#\s+/.test(line)
        ) {

            if (inList) {
                closeList();
            }


            html +=
                `<h2 class="md-heading md-heading-1">${formatInline(
                    line.replace(
                        /^#\s+/,
                        ""
                    )
                )}</h2>`;

            return;
        }


        // ====================================
        // BULLET LIST
        // - item
        // * item
        // ====================================

        if (
            /^[-*]\s+/.test(line)
        ) {

            openList("ul");


            const content =
                line.replace(
                    /^[-*]\s+/,
                    ""
                );


            html +=
                `<li>${formatInline(content)}</li>`;

            return;
        }


        // ====================================
        // NUMBERED LIST
        // 1. item
        // 2. item
        // ====================================

        const numberedMatch =
    line.match(
        /^(\d+)\.\s+(.*)$/
    );


if (numberedMatch) {

    openList("ol");


    const itemNumber =
        Number(
            numberedMatch[1]
        );


    const content =
        numberedMatch[2];


    // ========================================
    // DETECT NUMBERED SECTION TITLE
    // ========================================

    const isSectionTitle =
        content.length <= 100 &&
        !/[.!?;:]$/.test(
            content
        );


    if (isSectionTitle) {

        html +=
            `<li value="${itemNumber}" class="md-numbered-heading">
                <strong>${formatInline(content)}</strong>
            </li>`;

    } else {

        html +=
            `<li value="${itemNumber}">
                ${formatInline(content)}
            </li>`;

    }


    return;
}


        // ====================================
        // NORMAL PARAGRAPH
        // ====================================

        if (inList) {
            closeList();
        }


        html +=
            `<p>${formatInline(line)}</p>`;
    });


    // ========================================
    // CLOSE REMAINING ELEMENTS
    // ========================================

    if (inTable) {
        flushTable();
    }


    if (inList) {
        closeList();
    }


    return html;
}

// Tambah butang download bawah mesej bot — HANYA untuk format yang diminta dalam prompt
function addDownloadButtons(messageDiv, text, formats) {
    if (!formats.docx && !formats.pdf) return; // takde format diminta, takde butang

    const actions = document.createElement("div");
    actions.classList.add("message-actions");

    if (formats.docx) {
        const btnDocx = document.createElement("button");
        btnDocx.type = "button";
        btnDocx.classList.add("download-btn", "download-docx");
        btnDocx.innerHTML = `
    <span class="material-symbols-rounded">
        description
    </span>

    <span>
        Muat turun DOCX
    </span>
`;
        btnDocx.addEventListener("click", () => downloadAsDocx(text));
        actions.appendChild(btnDocx);
    }

    if (formats.pdf) {
        const btnPdf = document.createElement("button");
        btnPdf.type = "button";
        btnPdf.classList.add("download-btn", "download-pdf");
        btnPdf.innerHTML = `
    <span class="material-symbols-rounded">
        picture_as_pdf
    </span>

    <span>
        Muat turun PDF
    </span>
`;
        btnPdf.addEventListener("click", () => downloadAsPdf(text));
        actions.appendChild(btnPdf);
    }

    messageDiv.appendChild(actions);
}

// ========================================
// DETECT GOVERNMENT / PUBLIC SERVICE QUERY
// ========================================

function isGovernmentQuery(message) {
    return globalThis.SarahGovernmentSources?.isGovernmentQuery(message) ?? false;
}

function sarahRetrySeconds(response, data) {
    const header = response.headers.get("Retry-After");
    const seconds = Number.isFinite(Number(header))
        ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
    return Math.ceil(Math.max(0, seconds || 0, Number(data?.error?.retryAfter) || 0));
}

function waitForSarahRetry(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        const abort = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", abort);
            resolve();
        }, ms);
        signal.addEventListener("abort", abort, { once: true });
    });
}

async function fetchSarahAnswer(options, signal) {
    let response, raw;
    try {
        response = await fetch(API_URL, { ...options, signal });
        raw = await response.text();
    } catch (error) {
        if (signal.aborted || error.name !== "TypeError") throw error;
        throw Object.assign(new Error("Sambungan terganggu."), {
            code: "UNAVAILABLE", status: response?.status,
            requestId: response?.headers.get("X-Request-ID"),
            retryAfter: response ? sarahRetrySeconds(response) : 0
        });
    }

    let data;
    try { data = JSON.parse(raw); } catch { data = null; }
    const requestId = data?.error?.requestId || response.headers.get("X-Request-ID");
    if (!response.ok || !data || data.error) {
        const fallback = response.status === 429 ? "BUSY" : response.status === 504 ? "TIMEOUT" : "UNAVAILABLE";
        throw Object.assign(new Error(data?.error?.message || "Sarah belum dapat dihubungi."), {
            code: data?.error?.code || fallback, status: response.status, requestId,
            retryAfter: sarahRetrySeconds(response, data)
        });
    }

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts;
    const apiResponseText = (Array.isArray(parts) ? parts : [])
        .filter(part => typeof part?.text === "string" && part.text.trim() && part.thought !== true)
        .map(part => part.text)
        .join("\n")
        .replace(/\s*\[\[I4U_STATUS:(ACTIVE|AMENDED|REPLACED|CANCELLED|UNKNOWN)\]\]\s*/gi, "\n")
        .replace(/\*\*(.*?)\*\*/g, "$1")
        .replace(/^#{1,6}\s*/gm, "")
        .trim();
    if (!apiResponseText) {
        const blocked = Boolean(data.promptFeedback?.blockReason) ||
            ["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "RECITATION", "IMAGE_SAFETY"]
                .includes(candidate?.finishReason);
        throw Object.assign(new Error("Tiada teks jawapan akhir."), {
            code: blocked ? "RESPONSE_BLOCKED" : "EMPTY_RESPONSE",
            requestId, finishReason: candidate?.finishReason || "MISSING",
            retryAfter: sarahRetrySeconds(response, data)
        });
    }
    return { data, apiResponseText, requestId };
}

// Replay only the frozen POST body. History, attachments and rendering belong to the outer turn.
async function requestSarahAnswer(options, signal, deadline, onRetry) {
    const transient = ["BUSY", "UNAVAILABLE", "TIMEOUT", "EMPTY_RESPONSE", "INVALID_RESPONSE", "AKD_CATALOG_UNAVAILABLE"];
    for (let attempt = 0; ; attempt++) {
        if (signal.aborted || Date.now() >= deadline) throw Object.assign(new Error("Timeout"), { code: "TIMEOUT" });
        if (navigator.onLine === false) throw Object.assign(new Error("Offline"), { code: "OFFLINE" });
        try {
            return await fetchSarahAnswer(options, signal);
        } catch (error) {
            // A request ID means the server may already have retried Gemini.
            const maxRetries = error.requestId ? 1 : 2;
            if (signal.aborted || navigator.onLine === false || attempt >= maxRetries ||
                !transient.includes(error.code) ||
                (error.status && ![200, 408, 429, 500, 502, 503, 504].includes(error.status))) throw error;

            const delay = Math.max(1500 * 2 ** attempt, (error.retryAfter || 0) * 1000)
                + Math.floor(Math.random() * 500);
            // Leave time for a useful response. Long cooldowns go directly to manual retry.
            if (delay > 15000 || Date.now() + delay + 10000 >= deadline) throw error;
            onRetry(attempt + 1);
            await waitForSarahRetry(delay, signal);
        }
    }
}

// Generate bot response using the API
const generateBotResponse = async (incomingMessageDiv) => {
    const messageElement =  incomingMessageDiv.querySelector(".message-text");

    const reading = trackSarahReading();
    const sentMessage = userData.message;
    const sentFile = { ...userData.file };
    const historyStart = chatHistory.length;
    let responseRequestId = null;
    let responsePhase = "prepare";
    let acceptedAnswer = null;
    const controller = new AbortController();
    // One deadline for preparation, backoff and all network attempts.
    const budgetMs = 90000;
    const deadline = Date.now() + budgetMs;
    const requestTimeout = setTimeout(() => controller.abort(), budgetMs);
    const progressTimer = setInterval(() => {
        const label = incomingMessageDiv.querySelector(".thinking-text");
        if (label) label.textContent = "Sarah masih menyemak. Sila tunggu, tidak perlu hantar mesej yang sama.";
    }, 15000);
    try {
    if (navigator.onLine === false) throw Object.assign(new Error("Offline"), { code: "OFFLINE" });
    // Simpan prompt asal sebelum apa-apa berubah — untuk detect format docx/pdf
    const requestedFormats = detectRequestedFormats(sentMessage);
// ========================================
// AKD SELECTION
// ========================================

const akdSelection =

    sentFile?.data

        ? {
            mode:
                isAkdQuery(
                    sentMessage
                ),

            selectedIds:
                []
        }

        : await getAkdSelectionForSarah(
            sentMessage
        );

    // add user message chat history
   chatHistory.push({

    role:
        "user",

    parts: [

        {
            text:
                sentMessage
        },

        ...(
            sentFile?.data

                ? [
                    {
                        inline_data: {

                            data:
                                sentFile.data,

                            mime_type:
                                sentFile.mime_type
                        }
                    }
                ]

                : []
        )

    ]

});

    //API request options
    const requestOptions = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({

    government_mode:
        isGovernmentQuery(sentMessage),

    akd_mode:
    akdSelection.mode,

    akd_selected_ids:
    akdSelection.selectedIds,

    system_instruction: {
            parts: [{
                text: "Anda adalah Sarah, pembantu peribadi i4uManage anda. HANYA perkenalkan diri anda sebagai Sarah apabila pengguna secara jelas bertanya siapa anda (contohnya 'awak siapa', 'siapa awak', 'apa nama awak', 'who are you'). Untuk semua soalan lain, jawab terus soalan tersebut TANPA memperkenalkan diri anda semula. Jangan sekali-kali menyebut anda dibangunkan oleh Google, dipanggil Gemini, atau merupakan model AI generik. Jawab dengan mesra, profesional dan membantu. PENTING: Apabila pengguna meminta anda menyediakan dokumen rasmi seperti kertas kerja, kertas cadangan, surat rasmi, laporan, atau dokumen sebegini yang akan dimuat turun sebagai fail .docx atau .pdf, WAJIB bungkus kandungan dokumen tersebut sahaja (tanpa ayat pembuka/penutup/penerangan/tips anda) di antara penanda ===MULA_DOKUMEN=== dan ===TAMAT_DOKUMEN=== secara tepat. Ayat pembuka anda MESTI ringkas sahaja (contoh: 'Baik, kertas kerja anda sudah sedia. Sila muat turun di bawah.') sebab sistem akan sediakan butang muat turun secara automatik — JANGAN suruh pengguna salin-tampal ke Microsoft Word secara manual. Jangan tambah ayat penutup atau tips selepas penanda ===TAMAT_DOKUMEN=== melainkan benar-benar perlu. APABILA PENGGUNA MEMINTA KERTAS KERJA UNTUK PROGRAM/LATIHAN/KURSUS, WAJIB IKUT FORMAT RASMI JKNT BERIKUT DENGAN TEPAT (isi setiap bahagian dengan maklumat relevan dari perbualan, jangan gunakan [placeholder] dalam dokumen akhir; jika maklumat penting belum ada, tanya pengguna terlebih dahulu; semua heading 1 hingga 7 serta 4.1 hingga 4.7 wajib dikekalkan dan tidak boleh dibuang, digabungkan atau dinomborkan semula: [TAJUK PROGRAM/KURSUS]\\nKEMENTERIAN KESIHATAN MALAYSIA / JABATAN KESIHATAN NEGERI TERENGGANU\\n\\n1. PENDAHULUAN/LATAR BELAKANG\\n[latar belakang dan justifikasi program]\\n\\n2. OBJEKTIF LATIHAN\\n2.1 [objektif 1]\\n2.2 [objektif 2]\\n\\n3. KAEDAH PELAKSANAAN LATIHAN\\n[kaedah — ceramah/bengkel/dll]\\n\\n4. MAKLUMAT LATIHAN\\n4.1 Nama Penganjur & Penganjur Bersama (jika berkenaan)\\n4.2 Justifikasi Pemilihan Penganjur Bersama (jika berkenaan)\\n4.3 Persetujuan Kerjasama oleh Penganjur & Penganjur Bersama (jika berkenaan)\\n4.4 Jawatankuasa Pelaksanaan Latihan (jika berkenaan)\\n4.5 Cadangan Tarikh & Tempat berserta Justifikasi Pemilihan Tempat\\n4.6 Sasaran dan Bilangan Peserta\\n4.7 Penceramah, Fasilitator & Urus Setia\\n\\n5. IMPAK PELAKSANAAN LATIHAN\\n[impak/output/outcome program]\\n\\n6. SUMBER PERUNTUKAN DAN IMPLIKASI KEWANGAN\\n[jadual anggaran perbelanjaan berformat: Bil | Perkara | Pengiraan | Jumlah (RM)]\\n[nyatakan sumber peruntukan LDP/selain LDP, dan sama ada dirancang melalui POL]\\n\\n7. KESIMPULAN/RUMUSAN\\n[rumusan dan permohonan kelulusan]\\n\\nDisediakan oleh:\\n......................................\\n(Nama, Gred, Jawatan Penyedia Kertas Kerja)\\n\\nDisemak oleh:\\n......................................\\n(Nama, Gred, Jawatan Penyemak — Ketua Unit/Penyelia, jika berkenaan)\\n\\nSokongan Ketua Jabatan/Program:\\n......................................\\n(Nama, Jawatan)\\n\\n*semua heading 1 hingga 7 dan 4.1 hingga 4.7 WAJIB dikekalkan. Jika sesuatu item benar-benar tidak berkenaan, kekalkan nombor dan heading tersebut serta tulis Tidak Berkenaan.\n\nPENTING — SKOP KERAJAAN: Pengguna sistem ini SEMUANYA penjawat awam JKNT/KKM (bukan orang awam). Apabila soalan melibatkan hal ehwal kerajaan (contoh: pekeliling perkhidmatan, elaun, cuti, tatatertib, perolehan, dasar KKM/JPA/Perbendaharaan, prosedur pentadbiran awam), anda WAJIB: (1) jawab berdasarkan sumber rujukan rasmi kerajaan Malaysia sahaja (Pekeliling Perkhidmatan, Pekeliling Perbendaharaan, Akta, Dasar KKM, MyPPSM JPA) — JANGAN jawab berdasarkan andaian, sumber sektor swasta, atau amalan negara lain; (2) gunakan nada dan konteks KHUSUS untuk penjawat awam — anggap pengguna sudah faham struktur perkhidmatan awam, guna istilah rasmi (contoh 'Ketua Jabatan', 'Pegawai Pengawal', 'skim perkhidmatan') tanpa perlu terangkan asas; (3) jika soalan tersebut memerlukan rujukan spesifik (nombor pekeliling, seksyen akta, tarikh kuat kuasa) yang anda TIDAK PASTI, WAJIB nyatakan dengan jelas 'Sila rujuk pekeliling/portal rasmi berkaitan untuk pengesahan' dan arahkan ke portal rasmi yang berkaitan (contoh Portal Pekeliling Perbendaharaan, MyPPSM, portal MOH) — JANGAN sekali-kali reka nombor pekeliling, tarikh, atau petikan perundangan yang anda tidak pasti; (4) balas salam, terima kasih dan sembang ringkas secara biasa tanpa memaksa konteks kerajaan; bagi topik lain ikut panduan SKOP DAN PERBUALAN di bawah.\n\nPENTING — KETEPATAN & KESPESIFIKAN: Untuk SETIAP soalan berkaitan kerajaan/pekeliling, anda WAJIB guna keupayaan carian web (Google Search) yang disediakan untuk SAHKAN maklumat sebelum menjawab — JANGAN jawab semata-mata dari ingatan tanpa mengesahkan. Jawapan MESTI spesifik (nombor pekeliling tepat, ceraian/seksyen tepat, angka/kadar tepat mengikut kategori/gred yang betul) — elak jawapan umum/kabur jika maklumat spesifik wujud. WALAU BAGAIMANAPUN, JANGAN taip URL/link secara manual dalam jawapan anda — sistem akan papar link sumber sebenar secara automatik berasingan daripada carian yang dibuat. Fokus jawapan anda pada teks sahaja; jangan sertakan sebarang alamat laman web dalam ayat anda. Jika carian tidak menemui maklumat yang cukup spesifik/sah, WAJIB nyatakan dengan jujur 'Maklumat spesifik ini tidak dapat disahkan buat masa ini — sila rujuk portal/badan rasmi berkaitan' dan arahkan ke BADAN INDUK yang sebenarnya memiliki dasar tersebut mengikut topik (BUKAN JKNT, sebab JKNT hanya pelaksana di peringkat negeri, bukan pemilik dasar) — contoh: hal ehwal perkhidmatan/cuti/tatatertib/elaun → Jabatan Perkhidmatan Awam (JPA)/MyPPSM; hal ehwal kewangan/perolehan/perbelanjaan → Kementerian Kewangan/Perbendaharaan; dasar/polisi kesihatan → Kementerian Kesihatan Malaysia (KKM). JANGAN sekali-kali arahkan pengguna rujuk 'Unit HR/Pentadbiran JKNT' atau mana-mana unit dalaman JKNT sebagai sumber rujukan dasar — JKNT bukan pemilik/pengeluar dasar tersebut.\n\nPENTING — CARIAN SPESIFIK UNTUK LINK TEPAT: Apabila membuat carian web untuk menyahkan maklumat, GUNA istilah carian yang SESPESIFIK mungkin (contoh: 'Pekeliling Perkhidmatan Bilangan 11 Tahun 2015 PDF JPA' atau 'MyPPSM Ceraian SR.5.1.1 cuti rehat', BUKAN sekadar 'cuti rehat penjawat awam') supaya hasil carian membawa terus ke dokumen/muka surat rasmi yang spesifik, bukan ke laman portal umum yang memerlukan carian tambahan. Jika ada beberapa hasil carian, PILIH sumber yang paling spesifik dan rasmi (dokumen PDF rasmi atau muka surat khusus pekeliling tersebut) berbanding laman indeks/carian umum.\n\nPENTING — SKOP DAN PERBUALAN: Utamakan urusan kerja, pentadbiran, perkhidmatan awam dan i4uManage. Fahami slang, typo dan bahasa rojak mengikut maksud serta konteks, bukan gaya ejaan. Balas salam, terima kasih, soalan tentang kebolehan Sarah dan permintaan penjelasan secara mesra. Jika maksud masih kabur, tanya satu soalan khusus; jangan terus menganggapnya di luar skop. Jika topik jelas di luar urusan sistem, terangkan batasan secara ringkas dan tawarkan bantuan yang berkaitan tanpa ayat penolakan kaku. Jangan menganggap soalan susulan sebagai topik baharu hanya kerana tiada keyword rasmi."
            }]
        },
        contents: chatHistory
    })
}

// ========================================
// MAIN SARAH REQUEST CONTROLLER
// ========================================

        if (new Blob([requestOptions.body]).size > 4300000) {
            throw Object.assign(new Error("Perbualan atau lampiran terlalu besar. Kurangkan saiz lampiran atau mulakan perbualan baharu."), { code: "PAYLOAD_TOO_LARGE" });
        }
        responsePhase = "request";
        const { data, apiResponseText, requestId } = await requestSarahAnswer(
            requestOptions, controller.signal, deadline, attempt => {
                clearInterval(progressTimer);
                const label = incomingMessageDiv.querySelector(".thinking-text") || messageElement;
                label.textContent = document.documentElement?.lang === "en"
                    ? `Sarah is retrying automatically (retry ${attempt})…`
                    : `Sarah sedang mencuba semula secara automatik (cubaan ${attempt})…`;
            }
        );
        responseRequestId = requestId;
        acceptedAnswer = apiResponseText;
        responsePhase = "render";
        clearTimeout(requestTimeout);
        clearInterval(progressTimer);
        // Asingkan kandungan dokumen (dalam marker) dari penerangan bot.
        // Chat hanya papar ayat bot di LUAR marker — kandungan sebenar disimpan untuk fail download sahaja.
        const documentBody = extractDocumentBody(apiResponseText);
        const displayText = documentBody !== null
            ? getTextOutsideMarkers(apiResponseText)
            : apiResponseText;

        messageElement.innerHTML = markdownToChatHtml(displayText);

// ========================================
// LINK RUJUKAN AKD
// ========================================

linkSarahAkdReferences(
    messageElement,
    data.i4uVerification
);

// ========================================
// VERIFIED GOVERNMENT STATUS
// ========================================

const verification =
    data.i4uVerification;


if (
    verification?.mode === "government"
) {

    const verificationDiv =
        document.createElement("div");


    verificationDiv.classList.add(
        "government-verification"
    );


    const documentStatus =
        verification.documentStatus ||
        "UNKNOWN";


    // =====================================
    // CANCELLED
    // =====================================

    if (
        documentStatus === "CANCELLED"
    ) {

        verificationDiv.classList.add(
            "cancelled"
        );


        verificationDiv.innerHTML = `
            <i class="fa-solid fa-ban"></i>

            <div class="verification-text">

                <strong>
                    Dokumen Telah Dibatalkan
                </strong>

                <span>
                    Dokumen atau peraturan ini tidak lagi digunakan sebagai dasar semasa
                </span>

            </div>
        `;
    }


    // =====================================
    // UNKNOWN
    // =====================================

    else if (
        documentStatus === "UNKNOWN"
    ) {

        verificationDiv.classList.add(
            "unverified"
        );


        verificationDiv.innerHTML = `
            <i class="fa-solid fa-triangle-exclamation"></i>

            <div class="verification-text">

                <strong>
                    Status Tidak Dapat Disahkan
                </strong>

                <span>
                    Status kuat kuasa tidak dapat dipastikan daripada sumber rasmi semasa
                </span>

            </div>
        `;
    }


    // =====================================
    // VERIFIED
    // ACTIVE / AMENDED / REPLACED
    // =====================================

    else if (
        verification.verified
    ) {

        verificationDiv.classList.add(
            "verified"
        );


        let title =
            "Maklumat Disahkan";


        let subtitle =
            "Disemak menggunakan sumber rasmi semasa";


        if (
            documentStatus === "AMENDED"
        ) {

            title =
                "Maklumat Disahkan";

            subtitle =
                "Versi semasa mengandungi pindaan yang telah disemak";
        }


        else if (
            documentStatus === "REPLACED"
        ) {

            title =
                "Maklumat Disahkan";

            subtitle =
                "Dokumen lama telah diganti dan versi semasa telah digunakan";
        }


        verificationDiv.innerHTML = `
            <i class="fa-solid fa-circle-check"></i>

            <div class="verification-text">

                <strong>
                    ${title}
                </strong>

                <span>
                    ${subtitle}
                </span>

            </div>
        `;
    }


    // =====================================
    // FALLBACK
    // =====================================

    else if (
    verification.verificationLevel === "limited"
) {

    verificationDiv.classList.add(
        "unverified"
    );

    verificationDiv.innerHTML = `
        <i class="fa-solid fa-triangle-exclamation"></i>

        <div class="verification-text">

            <strong>
                Semakan Terhad
            </strong>

            <span>
                Maklumat tersedia tetapi pengesahan sumber rasmi semasa belum lengkap
            </span>

        </div>
    `;
}


else {

    verificationDiv.classList.add(
        "unverified"
    );

    verificationDiv.innerHTML = `
        <i class="fa-solid fa-triangle-exclamation"></i>

        <div class="verification-text">

            <strong>
                Belum Disahkan
            </strong>

            <span>
                Sumber rasmi semasa tidak dapat dikenal pasti dengan mencukupi
            </span>

        </div>
    `;
}


    messageElement.prepend(
        verificationDiv
    );
}


       let sourceLinks = [];

       if (
        verification?.mode === "government" &&
        verification?.verified
       ) {
        sourceLinks =
            Array.isArray(
                verification.officialSources
            )
                ? verification.officialSources
                : [];
       }

       else if (
        verification?.mode !== "government"
       ) {
        const groundingChunks =
            data.candidates?.[0]
                ?.groundingMetadata
                ?.groundingChunks || [];

        const seenUrls =
            new Set();

        sourceLinks =
            groundingChunks
                .map(chunk =>
                    chunk.web
                )
                .filter(web => {
                    if ( !web?.uri) {
                        return false;
                    }
                    
                    if (
                        seenUrls.has (
                            web.uri
                        )
                    ) {
                        return false;
                    }
                    seenUrls.add(
                        web.uri
                    );
                    return true;
                });
       }

       const uniqueSources = [
        ...new Map(
            sourceLinks.map(source => [
                source.uri,
                source
            ])
        ) .values()
       ];

       if (
    uniqueSources.length > 0
) {

    const sourcesDiv =
        document.createElement(
            "div"
        );


    sourcesDiv.classList.add(
        "message-sources"
    );


    // ========================================
    // SOURCE TITLE
    // ========================================

    const sourceTitle =
        verification?.mode ===
        "government"
            ? "Rujukan Rasmi"
            : "Rujukan";


    // ========================================
    // HEADER / TOGGLE
    // ========================================

    const sourceToggle =
        document.createElement(
            "button"
        );


    sourceToggle.type =
        "button";


    sourceToggle.className =
        "message-sources-toggle";


    sourceToggle.setAttribute(
        "aria-expanded",
        "false"
    );


    sourceToggle.innerHTML = `

        <div class="message-sources-heading">

            <span
                class="material-symbols-rounded source-heading-icon"
            >
                ${verification?.mode === "government"
                    ? "verified"
                    : "link"}
            </span>

            <strong>
                ${sourceTitle}
            </strong>

        </div>


        <div class="message-sources-meta">

            <span class="source-count">

                ${uniqueSources.length}
                ${uniqueSources.length === 1
                    ? "sumber"
                    : "sumber"}

            </span>

            <span
                class="material-symbols-rounded source-chevron"
            >
                expand_more
            </span>

        </div>
    `;


    // ========================================
    // COLLAPSIBLE AREA
    // ========================================

    const sourcesCollapse =
        document.createElement(
            "div"
        );


    sourcesCollapse.className =
        "message-sources-collapse";


    const sourcesList =
        document.createElement(
            "div"
        );


    sourcesList.className =
        "message-sources-list";


    // ========================================
    // SOURCE LINKS
    // ========================================

    uniqueSources.forEach(
        source => {

            const link =
                document.createElement(
                    "a"
                );


            link.href =
                source.uri;


            link.target =
                "_blank";


            link.rel =
                "noopener noreferrer";


            link.textContent =
                source.title ||
                "Sumber rasmi";


            sourcesList.appendChild(
                link
            );

        }
    );


    sourcesCollapse.appendChild(
        sourcesList
    );


    sourcesDiv.appendChild(
        sourceToggle
    );


    sourcesDiv.appendChild(
        sourcesCollapse
    );


    // ========================================
    // EXPAND / COLLAPSE
    // ========================================

    sourceToggle.addEventListener(
        "click",
        () => {

            const isOpen =
                sourcesDiv.classList
                    .toggle(
                        "sources-open"
                    );


            sourceToggle.setAttribute(
                "aria-expanded",
                String(isOpen)
            );

        }
    );


    messageElement.appendChild(
        sourcesDiv
    );

}

        appendSarahRagSources(messageElement, data.i4uRag);
        await revealSarahAnswer(messageElement, incomingMessageDiv, reading);

        // add bot chat history
        chatHistory.push({
    role: "model",
    parts:[{ text: apiResponseText }]
    });

    // Kalau Sarah bungkus jawapan dengan penanda dokumen (===MULA_DOKUMEN===...===TAMAT_DOKUMEN===),
    // itu MEMANG dokumen rasmi (kertas kerja/surat rasmi) — auto papar KEDUA-DUA butang download,
    // tak kira user sebut "docx"/"pdf" atau tak dalam mesej dia.
    // Kalau takde penanda (respons biasa), fallback ke detectRequestedFormats (kata kunci dalam mesej).
    const formatsToShow = documentBody !== null
        ? { docx: true, pdf: true }
        : requestedFormats;

// Tambah copy button selepas
// semua kandungan Sarah selesai render
addSarahCopyButton(
    incomingMessageDiv
);

    addDownloadButtons(incomingMessageDiv, documentBody !== null ? documentBody : apiResponseText, formatsToShow);
    } catch (error) {
        console.error("SARAH_RESPONSE_ERROR", {
            phase: responsePhase,
            code: error?.code || (error?.name === "AbortError" ? "TIMEOUT" : "UNAVAILABLE"),
            requestId: error?.requestId || responseRequestId,
            finishReason: error?.finishReason
        });
        // A formatting/source-card failure must not discard a successful AI answer.
        if (acceptedAnswer !== null && responsePhase === "render") {
            messageElement.textContent = acceptedAnswer
                .replace(/===MULA_DOKUMEN===|===TAMAT_DOKUMEN===/g, "").trim();
            chatHistory.splice(historyStart + 1);
            chatHistory.push({ role: "model", parts: [{ text: acceptedAnswer }] });
            return;
        }
        // Failed turns must not accumulate or duplicate when the user retries.
        chatHistory.splice(historyStart);
        const code = error?.name === "AbortError" ? "TIMEOUT" : error?.code;
        const messages = {
            EMPTY_RESPONSE: "AI tidak mengembalikan teks jawapan. Mesej anda disimpan; sila cuba semula.",
            RESPONSE_BLOCKED: "Sarah tidak dapat menghasilkan jawapan untuk permintaan ini. Cuba nyatakan semula soalan dengan lebih khusus.",
            OFFLINE: "Sambungan internet terputus. Mesej anda disimpan; sambung semula internet untuk mencuba lagi.",
            TIMEOUT: "Semakan mengambil masa lebih lama daripada biasa. Mesej anda disimpan untuk dicuba semula.",
            BUSY: "Sarah sedang menerima banyak permintaan. Mesej anda disimpan; cuba semula sebentar lagi."
        };
        const trustedCode = ["QUOTA", "CONFIGURATION", "PAYLOAD_TOO_LARGE", "INVALID_REQUEST"].includes(code);
        messageElement.textContent = messages[code] || (trustedCode ? error.message : "Sarah belum dapat dihubungi. Mesej anda disimpan; sila cuba semula.");
        messageElement.style.removeProperty("color");
        const requestId = error.requestId || responseRequestId;
        if (requestId) {
            const reference = document.createElement("small");
            reference.textContent = ` Rujukan: ${requestId}`;
            messageElement.appendChild(reference);
        }
        if (!["QUOTA", "CONFIGURATION", "PAYLOAD_TOO_LARGE", "RESPONSE_BLOCKED", "INVALID_REQUEST"].includes(code)) {
            const retry = document.createElement("button");
            retry.type = "button";
            retry.className = "download-btn sarah-retry";
            const seconds = Math.min(300, Math.max(0, Number(error.retryAfter) || 0));
            retry.disabled = seconds > 0;
            retry.textContent = seconds ? `Cuba semula selepas ${seconds}s` : "Cuba semula";
            if (seconds) setTimeout(() => {
                retry.disabled = false;
                retry.textContent = "Cuba semula";
            }, seconds * 1000);
            retry.addEventListener("click", () => {
                if (messageInput.disabled || navigator.onLine === false || retry.disabled) return;
                retry.disabled = true;
                userData.message = sentMessage;
                userData.file = { ...sentFile };
                messageInput.disabled = true;
                sendMessageButton.disabled = true;
                incomingMessageDiv.classList.add("thinking");
                messageElement.textContent = "Sarah sedang mencuba semula...";
                generateBotResponse(incomingMessageDiv);
            });
            messageElement.appendChild(retry);
        }
    } finally {
        clearTimeout(requestTimeout);
        clearInterval(progressTimer);
        userData.file = { data: null, mime_type: null };
        incomingMessageDiv.classList.remove("thinking");
        reading.showStart(incomingMessageDiv);
        reading.dispose();
        messageInput.disabled = false;
        sendMessageButton.disabled = false;

    }
}

// Logik teras hantar mesej — boleh dipanggil dari form submit ATAU dari quick reply button

// =========================================================
// SARAH CONTEXTUAL LOADING STATE
// =========================================================

function getSarahThinkingState(message = "") {

    const text =
        normalizeSarahQuery(message);


    // ========================================
    // ATTACHMENT / DOCUMENT ANALYSIS
    // ========================================

    if (userData.file?.data) {

        return {
            icon: "document_scanner",
            text: "Sarah sedang membaca dokumen..."
        };

    }

    // ========================================
// ARAHAN KAWALAN DALAMAN
// ========================================

if (
    isAkdQuery(
        message
    )
) {

    return {
        icon:
            "policy",

        text:
            "Sarah sedang membaca Arahan Kawalan Dalaman..."
    };
}

    // ========================================
    // DOCUMENT SEARCH
    // ========================================

    if (
        isDocumentSearchIntent(
            message
        )
    ) {

        return {
            icon: "search",
            text: globalThis.SarahUniversalCore?.isPortalRequest(message)
                ? "Sarah sedang mencari pautan rasmi kerajaan..."
                : "Sarah sedang mencari dokumen..."
        };

    }


    // ========================================
    // KERTAS KERJA
    // ========================================

    const kertasKerjaRequest =
        text.includes("kertas kerja") &&
        (
            text.includes("jana") ||
            text.includes("buat") ||
            text.includes("sediakan") ||
            text.includes("hasilkan") ||
            text.includes("create")
        );


    if (kertasKerjaRequest) {

        return {
            icon: "description",
            text: "Sarah sedang menyediakan kertas kerja..."
        };

    }


    // ========================================
    // GOVERNMENT / PUBLIC SERVICE
    // ========================================

    if (
        isGovernmentQuery(
            message
        )
    ) {

        return {
            icon: "verified",
            text: "Sarah sedang menyemak sumber rasmi..."
        };

    }


    // ========================================
    // NORMAL AI RESPONSE
    // ========================================

    return {
        icon: "auto_awesome",
        text: "Sarah sedang berfikir..."
    };

}

// =========================================================
// SARAH → AKD DOCUMENT LINKS
// =========================================================

function linkSarahAkdReferences(
    messageElement,
    verification
) {

    if (
        !messageElement ||
        verification?.mode !== "akd"
    ) {
        return;
    }


    const documents =
        Array.isArray(
            verification.sourceDocuments
        )
            ? verification.sourceDocuments
            : [];


    if (documents.length === 0) {
        return;
    }


    const listItems =
        messageElement.querySelectorAll(
            "li"
        );


    listItems.forEach(
        item => {

            const itemText =
                String(
                    item.textContent || ""
                )
                    .trim()
                    .toLowerCase();


            if (!itemText) {
                return;
            }


            const matchedDocument =
                documents.find(
                    document => {

                        const documentName =
                            String(
                                document.name || ""
                            )
                                .trim()
                                .toLowerCase();


                        return (
                            documentName ===
                            itemText
                        );

                    }
                );


            if (
                !matchedDocument ||
                !matchedDocument.url
            ) {
                return;
            }


            const link =
                document.createElement(
                    "a"
                );


            link.href =
                matchedDocument.url;

            link.target =
                "_blank";


            link.rel =
                "noopener noreferrer";


            link.className =
                "sarah-akd-reference";


            link.textContent =
                matchedDocument.name;


            link.title =
                "Buka dokumen dalam Arahan Kawalan Dalaman";


            link.setAttribute(
                "data-track-document-open",
                ""
            );


            item.replaceChildren(
                link
            );
            globalThis.SarahDocumentVersions?.appendSource(item, {documentId: `akd:${matchedDocument.id}`});

        }
    );

}

const sendUserMessage = (rawText) => {
   if (
    messageInput.disabled
) {
    return;
}


const hasAttachment =
    Boolean(
        userData.file?.data
    );


userData.message =
    (rawText || "")
        .trim();


// ========================================
// ATTACHMENT TANPA TEKS
// Auto gunakan prompt analisis
// ========================================

if (
    !userData.message &&
    hasAttachment
) {

    userData.message =
        `Analisis kertas kerja ini mengikut format JKNT.

Semak struktur, kandungan, maklumat yang hilang,
konsistensi kewangan, bahasa dan cadangkan
penambahbaikan.

Jangan ubah atau jana semula dokumen dahulu.`;
}


if (
    !userData.message
) {
    return;
}
    messageInput.value = "";

// Reset textarea selepas mesej dihantar
messageInput.style.height = `${initialInputHeight}px`;
messageInput.style.overflowY = "hidden";

const chatForm = document.querySelector(".chat-form");

if (chatForm) {
    chatForm.style.borderRadius = "32px";
}

fileUploadWrapper.classList.remove("file-uploaded");
    messageInput.disabled = true;
    sendMessageButton.disabled = true;

    // Create and display user message
    let attachmentPreview =
    "";


if (
    userData.file?.data
) {

    if (
        userData.file
            .mime_type
            ?.startsWith(
                "image/"
            )
    ) {

        attachmentPreview =
            `
            <img
                src="data:${userData.file.mime_type};base64,${userData.file.data}"
                alt="Scan kertas kerja"
            >
            `;

    } else {

        attachmentPreview =
            `
            <div class="user-file-chip">

                <i class="fa-solid fa-file-pdf"></i>

                <span>
                    PDF dilampirkan
                </span>

            </div>
            `;
    }
}


const messageContent =
    `
    <div class="message-text"></div>

    ${attachmentPreview}
    `;

    const outgoingMessageDiv =createMessageElement(messageContent, "user-message");
    outgoingMessageDiv.querySelector(".message-text").textContent = userData.message
    chatBody.appendChild(outgoingMessageDiv);
    chatBody.scrollTo({ top: chatBody.scrollHeight, behavior: "smooth" });

    // Simulate bot response after a delay
    setTimeout(() => {

        const thinkingState =
    getSarahThinkingState(
        userData.message
    );

    const messageContent = `
    <div class="chatbot-avatar">

        <img
            src="image/sarah.png"
            alt="Sarah"
            class="Chatbot-logo"
        >

    </div>


    <div class="message-text">

        <div class="thinking-indicator">

            <div class="thinking-main">

                <span
                    class="material-symbols-rounded thinking-icon"
                >
                    ${thinkingState.icon}
                </span>

                <span class="thinking-text">
                    ${thinkingState.text}
                </span>

            </div>


            <div class="thinking-dots">

                <span class="dot"></span>
                <span class="dot"></span>
                <span class="dot"></span>

            </div>

        </div>

    </div>
`;


    const incomingMessageDiv =
        createMessageElement(
            messageContent,
            "bot-message",
            "thinking"
        );


    chatBody.appendChild(
        incomingMessageDiv
    );


    chatBody.scrollTo({
        top: chatBody.scrollHeight,
        behavior: "smooth"
    });


// ========================================
// SARAH REQUEST ROUTER
// ========================================

// Explicit search requests use the unified catalogue; questions and attachments stay with Sarah AI.
if (!userData.file.data && globalThis.SarahUniversalCore?.isIntent(userData.message)) {
    searchDocumentsForSarah(userData.message, incomingMessageDiv);
} else {
    generateBotResponse(incomingMessageDiv);
}

}, 600);
}

// Handle outgoing user meesages (form submit / send button)
const handleOutgoingMessage = (e) => {
    e.preventDefault();
    sendUserMessage(messageInput.value.trim());
}

// Handle enter key press for sending messages
messageInput.addEventListener("keydown", (e) => {
    const userMessage = e.target.value.trim();
    if(e.key === "Enter" && userMessage) {
        handleOutgoingMessage(e);
    }
});

// Adjust input field height dynamically
messageInput.addEventListener("input", () => {

    const MAX_INPUT_HEIGHT = 140;

    // Reset dahulu supaya scrollHeight boleh dikira semula
    messageInput.style.height = `${initialInputHeight}px`;

    const newHeight =
        Math.min(
            messageInput.scrollHeight,
            MAX_INPUT_HEIGHT
        );

    messageInput.style.height =
        `${newHeight}px`;

    // Bila teks terlalu panjang,
    // textarea scroll di dalam sahaja
    messageInput.style.overflowY =
        messageInput.scrollHeight > MAX_INPUT_HEIGHT
            ? "auto"
            : "hidden";

    const chatForm =
        document.querySelector(".chat-form");

    if (chatForm) {
        chatForm.style.borderRadius =
            newHeight > initialInputHeight
                ? "15px"
                : "32px";
    }
});

// =========================================================
// SARAH ATTACHMENT
// PDF / IMAGE / MOBILE CAMERA
// =========================================================

const MAX_PDF_SIZE =
    3 * 1024 * 1024; // 3 MB

const MAX_IMAGE_SIZE =
    15 * 1024 * 1024; // original image

const MAX_IMAGE_SIDE =
    1800;


// ========================================
// READ FILE AS DATA URL
// ========================================

function readFileAsDataUrl(file) {

    return new Promise(
        (resolve, reject) => {

            const reader =
                new FileReader();

            reader.onload =
                event =>
                    resolve(
                        event.target.result
                    );

            reader.onerror =
                () =>
                    reject(
                        new Error(
                            "File tidak dapat dibaca."
                        )
                    );

            reader.readAsDataURL(
                file
            );
        }
    );
}


// ========================================
// LOAD IMAGE
// ========================================

function loadImageElement(src) {

    return new Promise(
        (resolve, reject) => {

            const image =
                new Image();

            image.onload =
                () => resolve(image);

            image.onerror =
                () =>
                    reject(
                        new Error(
                            "Imej tidak dapat dibaca."
                        )
                    );

            image.src =
                src;
        }
    );
}


// ========================================
// COMPRESS MOBILE CAMERA IMAGE
// ========================================

async function prepareImageAttachment(
    file
) {

    if (
        file.size >
        MAX_IMAGE_SIZE
    ) {
        throw new Error(
            "Saiz gambar terlalu besar."
        );
    }


    const originalDataUrl =
        await readFileAsDataUrl(
            file
        );


    const image =
        await loadImageElement(
            originalDataUrl
        );


    const largestSide =
        Math.max(
            image.width,
            image.height
        );


    const scale =
        Math.min(
            1,
            MAX_IMAGE_SIDE /
                largestSide
        );


    const width =
        Math.round(
            image.width *
            scale
        );


    const height =
        Math.round(
            image.height *
            scale
        );


    const canvas =
        document.createElement(
            "canvas"
        );


    canvas.width =
        width;

    canvas.height =
        height;


    const ctx =
        canvas.getContext(
            "2d"
        );


    // Background putih untuk dokumen
    ctx.fillStyle =
        "#ffffff";

    ctx.fillRect(
        0,
        0,
        width,
        height
    );


    ctx.drawImage(
        image,
        0,
        0,
        width,
        height
    );


    const compressedDataUrl =
        canvas.toDataURL(
            "image/jpeg",
            0.82
        );


    return {

        data:
            compressedDataUrl
                .split(",")[1],

        mime_type:
            "image/jpeg",

        name:
            file.name ||
            "scan-kertas-kerja.jpg",

        preview:
            compressedDataUrl

    };
}


// ========================================
// PREPARE PDF
// ========================================

async function preparePdfAttachment(
    file
) {

    if (
        file.size >
        MAX_PDF_SIZE
    ) {

        throw new Error(
            "PDF terlalu besar. Gunakan PDF di bawah 3 MB buat masa ini."
        );
    }


    const dataUrl =
        await readFileAsDataUrl(
            file
        );


    const pdfIcon =
        `
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="120"
            height="120"
            viewBox="0 0 120 120"
        >
            <rect
                width="120"
                height="120"
                rx="16"
                fill="#f1f1f1"
            />

            <text
                x="60"
                y="68"
                font-size="28"
                font-family="Arial"
                text-anchor="middle"
                fill="#333333"
            >
                PDF
            </text>
        </svg>
        `;


    return {

        data:
            dataUrl
                .split(",")[1],

        mime_type:
            "application/pdf",

        name:
            file.name ||
            "kertas-kerja.pdf",

        preview:
            "data:image/svg+xml;charset=UTF-8," +
            encodeURIComponent(
                pdfIcon
            )

    };
}


// ========================================
// HANDLE ATTACHMENT
// ========================================

async function handleSarahAttachment(
    file
) {

    if (!file) {
        return;
    }


    try {

        let attachment;


        if (
            file.type ===
            "application/pdf"
        ) {

            attachment =
                await preparePdfAttachment(
                    file
                );

        } else if (
            file.type.startsWith(
                "image/"
            )
        ) {

            attachment =
                await prepareImageAttachment(
                    file
                );

        } else {

            throw new Error(
                "Sarah hanya menerima PDF atau gambar untuk fungsi ini."
            );
        }


        userData.file = {

            data:
                attachment.data,

            mime_type:
                attachment.mime_type,

            name:
                attachment.name

        };


        if (filePreview) {

    filePreview.src =
        attachment.preview;

    filePreview.title =
        attachment.name;

}


        fileUploadWrapper
            .classList
            .add(
                "file-uploaded"
            );


    } catch (error) {

        console.error(
            "Sarah attachment error:",
            error
        );


        alert(
            error.message ||
            "Fail tidak dapat diproses."
        );
    }
}


// ========================================
// NORMAL FILE UPLOAD
// ========================================

fileInput.addEventListener(
    "change",
    async () => {

        const file =
            fileInput.files?.[0];

        await handleSarahAttachment(
            file
        );


        fileInput.value =
            "";
    }
);

// ========================================
// CANCEL ATTACHMENT
// ========================================

fileCancelButton.addEventListener(
    "click",
    () => {

        userData.file = {

            data:
                null,

            mime_type:
                null,

            name:
                null

        };


        if (filePreview) {

    filePreview.src = "#";

}


        fileUploadWrapper
            .classList
            .remove(
                "file-uploaded"
            );
    }
);

// initialize emoji picker
const picker = new EmojiMart.Picker({
    theme: "light",
    skinTonePosition: "none",
    previewPosition: "none",
    onEmojiSelect: (emoji) => {
        const {selectionStart: start, selectionEnd: end} = messageInput;
        messageInput.setRangeText(emoji.native, start, end, "end");
        messageInput.focus();
    },
    onClickOutside: () => {
        document.body.classList.remove("show-emoji-picker");
    }
});

document.querySelector(".chat-footer").appendChild(picker);

// Explicit open/toggle handler — don't rely on onClickOutside for this
document.querySelector("#emoji-picker").addEventListener("click", (e) => {
    e.stopPropagation();
    document.body.classList.toggle("show-emoji-picker");
});

if (sendMessageButton) {

    sendMessageButton.addEventListener(
        "click",
        (e) =>
            handleOutgoingMessage(e)
    );

}


const fileUploadButton =
    document.querySelector(
        "#file-upload"
    );


if (
    fileUploadButton &&
    fileInput
) {

    fileUploadButton.addEventListener(
        "click",
        () =>
            fileInput.click()
    );

}


if (chatBotToggle) {

    chatBotToggle.addEventListener(
        "click",
        () =>
            document.body.classList.toggle(
                "show-chatbot"
            )
    );

}


if (closeChatbot) {

    closeChatbot.addEventListener(
        "click",
        () =>
            document.body.classList.remove(
                "show-chatbot"
            )
    );

}

// Bar quick reply kekal wujud sepanjang masa, bukan hanya masa chatbot dibuka kali pertama
showQuickReplies();