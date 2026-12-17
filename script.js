// ========================================
// 1. SUPABASE CONFIGURATION
// ========================================

const SUPABASE_URL = "https://adzhwifgxqbnwcybbvgw.supabase.co";

const SUPABASE_KEY = "sb_publishable_rIivbgYKe-WNW1650X8xag_exNhZuzj";

const db = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_KEY,

    {
        auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
            storageKey: "bubble-auth"
        }
    }
);


// ========================================
// 2. HTML ELEMENTS
// ========================================

const $ = (id) => document.getElementById(id);

// Screens

const loginScreen = $("loginScreen");
const chatScreen = $("chatScreen");

// Authentication

const inviteStatus = $("inviteStatus");
const loginError = $("loginError");

const logoutButton = $("logoutButton");
const themeButton = $("themeButton");

// Contact information

const contactName = $("contactName");
const avatar = $("avatar");

const connectionStatus = $("connectionStatus");
const statusDot = $("statusDot");

// Conversation

const messages = $("messages");

const messageForm = $("messageForm");
const messageInput = $("messageInput");

const sendButton = $("sendButton");
const heartButton = $("heartButton");

const chatError = $("chatError");
const scrollButton = $("scrollButton");

// Search

const searchButton = $("searchButton");
const searchPanel = $("searchPanel");
const searchInput = $("searchInput");

const searchCount = $("searchCount");

const previousResult = $("previousResult");
const nextResult = $("nextResult");

const closeSearch = $("closeSearch");

// Typing indicator

const typingIndicator = $("typingIndicator");
const typingText = $("typingText");


// ========================================
// 3. GLOBAL VARIABLES
// ========================================

let currentUser = null;

let messageChannel = null;
let typingChannel = null;

let messageHistory = new Map();

let searchResults = [];
let currentResult = 0;

let typingTimer = null;
let incomingTypingTimer = null;

let refreshTimer = null;

let lastTypingTime = 0;

let sessionVersion = 0;

let hasOlderMessages = false;
let loadingOlder = false;

const PAGE_SIZE = 100;


// ========================================
// 4. DAY AND NIGHT MODE
// ========================================

function updateTheme(darkMode) {

    document.body.classList.toggle(
        "dark",
        darkMode
    );

    themeButton.textContent = darkMode
        ? "☀ Day"
        : "☾ Night";

    const themeColor = document.querySelector(
        'meta[name="theme-color"]'
    );

    themeColor.content = darkMode
        ? "#09090b"
        : "#faf7f2";

    localStorage.setItem(
        "bubble-theme",
        darkMode ? "dark" : "light"
    );
}


// Load previous theme preference

const savedTheme = localStorage.getItem(
    "bubble-theme"
);

updateTheme(savedTheme === "dark");


// Change theme when button is clicked

themeButton.addEventListener("click", () => {

    const darkMode =
        document.body.classList.contains("dark");

    updateTheme(!darkMode);
});


// ========================================
// 5. PRIVATE INVITATION LOGIN
// ========================================

async function invitationLogin(tokenHash) {

    inviteStatus.textContent =
        "Opening your little space... ♡";

    loginError.textContent = "";

    try {

        const { data, error } =
            await db.auth.verifyOtp({

                token_hash: tokenHash,
                type: "email"

            });

        if (error || !data.user) {

            throw error ||
                new Error("Invalid invitation");
        }

        await openChat(data.user);

    } catch (error) {

        inviteStatus.textContent =
            "Invitation unavailable";

        loginError.textContent =
            "Your invitation is invalid, expired or already used.";
    }
}


// ========================================
// 6. INITIALISE APPLICATION
// ========================================

async function initialiseApp() {

    try {

        // Check for private invitation

        const params = new URLSearchParams(
            window.location.hash.substring(1)
        );

        const tokenHash = params.get("invite");

        if (tokenHash) {

            // Remove private token from URL

            window.history.replaceState(
                {},
                document.title,
                window.location.pathname
            );

            await invitationLogin(tokenHash);

            return;
        }

        // Check existing login session

        const { data, error } =
            await db.auth.getSession();

        if (error) {
            throw error;
        }

        if (data.session) {

            await openChat(data.session.user);

        } else {

            inviteStatus.textContent =
                "Open your private invitation to enter.";
        }

    } catch (error) {

        loginError.textContent =
            "Unable to connect to Bubble.";
    }
}


// ========================================
// 7. OPEN CHAT
// ========================================

async function openChat(user) {

    if (!user) return;

    const version = ++sessionVersion;

    // Verify membership with database

    const { data: member, error } = await db
        .from("members")
        .select("display_name")
        .eq("id", user.id)
        .maybeSingle();

    if (version !== sessionVersion) return;

    if (error || !member) {

        await db.auth.signOut({
            scope: "local"
        });

        loginError.textContent =
            "Unable to verify your Bubble membership.";

        return;
    }

    currentUser = user;

    messageHistory.clear();

    // Display conversation screen

    loginScreen.hidden = true;
    chatScreen.hidden = false;

    logoutButton.hidden = false;

    chatError.textContent = "";

    // Identify the other person

    const otherPerson =
        member.display_name === "Coca"
            ? "Mohsin"
            : "Coca";

    contactName.textContent = otherPerson;

    avatar.textContent =
        otherPerson.charAt(0);

    typingText.textContent =
        `${otherPerson} is typing...`;

    connectionStatus.textContent =
        "Connecting...";

    messages.replaceChildren();

    // Connect real-time services

    subscribeToMessages(version);

    setupTypingChannel(version);

    // Retrieve saved messages

    await loadMessages(version, true);

    if (version !== sessionVersion) return;

    // Backup refresh every 15 seconds

    clearInterval(refreshTimer);

    refreshTimer = setInterval(() => {

        if (currentUser && !document.hidden) {

            loadMessages(version);
        }

    }, 15000);
}


// ========================================
// 8. LOAD MESSAGE HISTORY
// ========================================

async function loadMessages(
    version,
    initial = false
) {

    if (!currentUser) return;

    const { data, error } = await db
        .from("messages")
        .select(
            "id, sender_id, content, created_at"
        )
        .order("id", {
            ascending: false
        })
        .limit(PAGE_SIZE);

    if (version !== sessionVersion) return;

    if (error) {

        chatError.textContent =
            "Unable to load messages.";

        return;
    }

    let changed = false;

    for (const message of data) {

        if (!messageHistory.has(message.id)) {

            messageHistory.set(
                message.id,
                message
            );

            changed = true;
        }
    }

    if (initial) {

        hasOlderMessages =
            data.length === PAGE_SIZE;
    }

    if (initial || changed) {

        renderMessages(initial);
    }
}


// ========================================
// 9. LOAD EARLIER MESSAGES
// ========================================

async function loadOlderMessages() {

    if (
        loadingOlder ||
        !currentUser ||
        !messageHistory.size
    ) {
        return;
    }

    loadingOlder = true;

    const version = sessionVersion;

    const oldestId = Array.from(
        messageHistory.keys()
    ).reduce(
        (minimum, id) => Math.min(minimum, id)
    );

    const previousHeight = messages.scrollHeight;
    const previousTop = messages.scrollTop;

    try {

        const { data, error } = await db
            .from("messages")
            .select(
                "id, sender_id, content, created_at"
            )
            .lt("id", oldestId)
            .order("id", {
                ascending: false
            })
            .limit(PAGE_SIZE);

        if (version !== sessionVersion) return;

        if (error) {
            throw error;
        }

        for (const message of data) {

            messageHistory.set(
                message.id,
                message
            );
        }

        hasOlderMessages =
            data.length === PAGE_SIZE;

        renderMessages(false);

        messages.scrollTop =
            previousTop +
            messages.scrollHeight -
            previousHeight;

    } catch (error) {

        chatError.textContent =
            "Unable to load earlier messages.";

    } finally {

        loadingOlder = false;
    }
}


// ========================================
// 10. DISPLAY MESSAGES
// ========================================

function renderMessages(
    forceScroll = false,
    newMessageId = null
) {

    if (!currentUser) return;

    const nearBottom =
        messages.scrollHeight -
        messages.scrollTop -
        messages.clientHeight < 120;

    const previousTop = messages.scrollTop;

    messages.replaceChildren();

    const sortedMessages = Array.from(
        messageHistory.values()
    ).sort((a, b) => a.id - b.id);

    // Empty conversation

    if (sortedMessages.length === 0) {

        displayEmptyChat();

        return;
    }

    // Earlier messages button

    if (hasOlderMessages) {

        const older =
            document.createElement("button");

        older.className = "load-older";

        older.textContent =
            "↑ Earlier messages";

        older.onclick = loadOlderMessages;

        messages.appendChild(older);
    }

    let previousDate = "";

    for (const message of sortedMessages) {

        const date = new Date(
            message.created_at
        );

        const dateString = formatDate(date);

        // Create date divider

        if (dateString !== previousDate) {

            const divider =
                document.createElement("div");

            divider.className = "date-divider";

            divider.textContent = dateString;

            messages.appendChild(divider);

            previousDate = dateString;
        }

        // Create message bubble

        const isMine =
            message.sender_id === currentUser.id;

        const container =
            document.createElement("div");

        container.className = isMine
            ? "message sent"
            : "message received";

        container.dataset.id = message.id;

        if (message.id === newMessageId) {

            container.classList.add("new");
        }

        // Message content

        const bubble =
            document.createElement("div");

        bubble.className = "bubble";

        bubble.textContent = message.content;

        bubble.dir = "auto";

        // Timestamp

        const timestamp =
            document.createElement("span");

        timestamp.className = "timestamp";

        timestamp.textContent =
            date.toLocaleTimeString([], {

                hour: "2-digit",
                minute: "2-digit"

            });

        container.append(
            bubble,
            timestamp
        );

        messages.appendChild(container);
    }

    // Restore search highlights

    if (searchInput.value.trim()) {

        performSearch(false);
    }

    // Restore scroll position

    if (forceScroll || nearBottom) {

        scrollToBottom();

    } else {

        messages.scrollTop = previousTop;
    }
}


// ========================================
// 11. EMPTY CONVERSATION
// ========================================

function displayEmptyChat() {

    const empty = document.createElement("div");

    empty.className = "empty-chat";

    const heart = document.createElement("div");

    heart.className = "empty-heart";
    heart.textContent = "♡";

    const heading = document.createElement("h3");

    heading.textContent = "Just the two of us.";

    const text = document.createElement("p");

    text.textContent =
        "Every little story starts somewhere.";

    empty.append(
        heart,
        heading,
        text
    );

    messages.appendChild(empty);
}


// ========================================
// 12. DATE FORMATTING
// ========================================

function formatDate(date) {

    const today = new Date();

    const yesterday = new Date();

    yesterday.setDate(
        today.getDate() - 1
    );

    if (
        date.toDateString() ===
        today.toDateString()
    ) {
        return "Today";
    }

    if (
        date.toDateString() ===
        yesterday.toDateString()
    ) {
        return "Yesterday";
    }

    return date.toLocaleDateString(
        undefined,
        {
            day: "numeric",
            month: "long",
            year: "numeric"
        }
    );
}


// ========================================
// 13. SEND MESSAGE
// ========================================

messageForm.addEventListener(
    "submit",
    async (event) => {

        event.preventDefault();

        const content =
            messageInput.value.trim();

        if (
            !content ||
            !currentUser ||
            sendButton.disabled
        ) {
            return;
        }

        const version = sessionVersion;

        const originalText = messageInput.value;

        sendButton.disabled = true;

        chatError.textContent = "";

        sendTypingStatus(false);

        try {

            const { data, error } = await db
                .from("messages")
                .insert({

                    content: content

                })
                .select()
                .single();

            if (version !== sessionVersion) return;

            if (error) {
                throw error;
            }

            messageHistory.set(
                data.id,
                data
            );

            if (
                messageInput.value === originalText
            ) {

                messageInput.value = "";

                messageInput.style.height =
                    "auto";
            }

            renderMessages(true, data.id);

            messageInput.focus();

        } catch (error) {

            chatError.textContent =
                "Message could not be sent. Please try again.";

        } finally {

            sendButton.disabled = false;
        }
    }
);


// ========================================
// 14. REAL-TIME MESSAGING
// ========================================

function subscribeToMessages(version) {

    if (messageChannel) {

        db.removeChannel(messageChannel);
    }

    messageChannel = db

        .channel("bubble-messages-" + version)

        .on(

            "postgres_changes",

            {
                event: "INSERT",
                schema: "public",
                table: "messages"
            },

            (payload) => {

                if (
                    version !== sessionVersion ||
                    !currentUser
                ) {
                    return;
                }

                const message = payload.new;

                if (
                    messageHistory.has(message.id)
                ) {
                    return;
                }

                messageHistory.set(
                    message.id,
                    message
                );

                if (
                    message.sender_id !==
                    currentUser.id
                ) {

                    typingIndicator.hidden = true;
                }

                renderMessages(
                    false,
                    message.id
                );
            }
        )

        .subscribe((status) => {

            if (version !== sessionVersion) {
                return;
            }

            if (status === "SUBSCRIBED") {

                connectionStatus.textContent =
                    "Connected ♡";

                statusDot.classList.add(
                    "connected"
                );

                loadMessages(version);

            } else if (

                status === "CHANNEL_ERROR" ||
                status === "TIMED_OUT" ||
                status === "CLOSED"

            ) {

                connectionStatus.textContent =
                    "Reconnecting...";

                statusDot.classList.remove(
                    "connected"
                );
            }
        });
}


// ========================================
// 15. PRIVATE TYPING CHANNEL
// ========================================

function setupTypingChannel(version) {

    if (typingChannel) {

        db.removeChannel(typingChannel);
    }

    typingChannel = db

        .channel("bubble-private", {

            config: {

                private: true,

                broadcast: {
                    self: false
                }
            }
        })

        .on(

            "broadcast",

            {
                event: "typing"
            },

            ({ payload }) => {

                if (
                    version !== sessionVersion ||
                    !currentUser
                ) {
                    return;
                }

                if (
                    payload.sender === currentUser.id
                ) {
                    return;
                }

                clearTimeout(
                    incomingTypingTimer
                );

                if (payload.typing) {

                    typingIndicator.hidden = false;

                    incomingTypingTimer =
                        setTimeout(() => {

                            typingIndicator.hidden = true;

                        }, 3000);

                } else {

                    typingIndicator.hidden = true;
                }
            }
        )

        .subscribe();
}


// ========================================
// 16. SEND TYPING STATUS
// ========================================

function sendTypingStatus(isTyping) {

    if (!typingChannel || !currentUser) {
        return;
    }

    typingChannel.send({

        type: "broadcast",

        event: "typing",

        payload: {

            sender: currentUser.id,
            typing: isTyping

        }

    }).catch(() => {
        // Messaging can continue without typing events.
    });
}


// ========================================
// 17. MESSAGE INPUT BEHAVIOUR
// ========================================

messageInput.addEventListener("input", () => {

    // Automatically resize textbox

    messageInput.style.height = "auto";

    messageInput.style.height =
        Math.min(
            messageInput.scrollHeight,
            130
        ) + "px";

    // Typing status

    clearTimeout(typingTimer);

    if (!messageInput.value.trim()) {

        sendTypingStatus(false);

        lastTypingTime = 0;

        return;
    }

    const now = Date.now();

    if (now - lastTypingTime > 1000) {

        sendTypingStatus(true);

        lastTypingTime = now;
    }

    typingTimer = setTimeout(() => {

        sendTypingStatus(false);

        lastTypingTime = 0;

    }, 1800);
});


// ========================================
// 18. ENTER TO SEND MESSAGE
// ========================================

messageInput.addEventListener(
    "keydown",
    (event) => {

        if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.isComposing
        ) {

            event.preventDefault();

            messageForm.requestSubmit();
        }
    }
);


// ========================================
// 19. QUICK HEART BUTTON
// ========================================

heartButton.addEventListener("click", () => {

    if (messageInput.value.length >= 3000) {
        return;
    }

    const start = messageInput.selectionStart;

    const end = messageInput.selectionEnd;

    messageInput.setRangeText(
        "♡",
        start,
        end,
        "end"
    );

    messageInput.focus();

    messageInput.dispatchEvent(
        new Event("input")
    );
});


// ========================================
// 20. SCROLL TO BOTTOM
// ========================================

function scrollToBottom() {

    messages.scrollTop = messages.scrollHeight;

    scrollButton.hidden = true;
}

messages.addEventListener("scroll", () => {

    const distanceFromBottom =
        messages.scrollHeight -
        messages.scrollTop -
        messages.clientHeight;

    scrollButton.hidden =
        distanceFromBottom < 180;
});

scrollButton.addEventListener("click", () => {

    messages.scrollTo({

        top: messages.scrollHeight,
        behavior: "smooth"

    });
});


// ========================================
// 21. OPEN SEARCH PANEL
// ========================================

searchButton.addEventListener("click", () => {

    searchPanel.hidden = false;

    searchInput.focus();
});


// ========================================
// 22. SEARCH MESSAGES
// ========================================

function performSearch(jumpToResult = true) {

    const keyword = searchInput.value.trim();

    searchResults = [];

    const bubbles = messages.querySelectorAll(
        ".bubble"
    );

    // Remove previous highlights

    bubbles.forEach((bubble) => {

        bubble.textContent = bubble.textContent;
    });

    if (!keyword) {

        searchCount.textContent = "";

        currentResult = 0;

        return;
    }

    // Escape regular expression characters

    const escapedKeyword = keyword.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
    );

    const pattern = new RegExp(
        escapedKeyword,
        "giu"
    );

    bubbles.forEach((bubble) => {

        const text = bubble.textContent;

        const fragment =
            document.createDocumentFragment();

        let previousEnd = 0;

        for (const match of text.matchAll(pattern)) {

            fragment.append(

                text.slice(
                    previousEnd,
                    match.index
                )
            );

            const mark =
                document.createElement("mark");

            mark.textContent = match[0];

            fragment.appendChild(mark);

            searchResults.push(mark);

            previousEnd =
                match.index + match[0].length;
        }

        fragment.append(
            text.slice(previousEnd)
        );

        bubble.replaceChildren(fragment);
    });

    if (!searchResults.length) {

        searchCount.textContent = "No matches";

        currentResult = 0;

        return;
    }

    if (jumpToResult) {

        currentResult = searchResults.length - 1;
    }

    currentResult = Math.min(
        currentResult,
        searchResults.length - 1
    );

    displaySearchResult(jumpToResult);
}


// ========================================
// 23. DISPLAY SEARCH RESULT
// ========================================

function displaySearchResult(scroll = true) {

    if (!searchResults.length) return;

    searchResults.forEach((mark) => {

        mark.classList.remove("active");
    });

    const selected =
        searchResults[currentResult];

    selected.classList.add("active");

    searchCount.textContent =
        `${currentResult + 1} / ${searchResults.length}`;

    if (scroll) {

        selected.scrollIntoView({

            behavior: "smooth",
            block: "center"

        });
    }
}


// ========================================
// 24. PREVIOUS AND NEXT RESULTS
// ========================================

function changeSearchResult(direction) {

    if (!searchResults.length) return;

    currentResult = (

        currentResult +
        direction +
        searchResults.length

    ) % searchResults.length;

    displaySearchResult();
}

searchInput.addEventListener("input", () => {

    performSearch();
});

previousResult.addEventListener("click", () => {

    changeSearchResult(-1);
});

nextResult.addEventListener("click", () => {

    changeSearchResult(1);
});

searchInput.addEventListener(
    "keydown",
    (event) => {

        if (event.key === "Enter") {

            event.preventDefault();

            changeSearchResult(
                event.shiftKey ? -1 : 1
            );
        }

        if (event.key === "Escape") {

            closeSearchPanel();
        }
    }
);


// ========================================
// 25. CLOSE SEARCH PANEL
// ========================================

function closeSearchPanel() {

    searchPanel.hidden = true;

    searchInput.value = "";

    performSearch(false);

    searchResults = [];

    currentResult = 0;
}

closeSearch.addEventListener(
    "click",
    closeSearchPanel
);


// ========================================
// 26. CLEAR SESSION
// ========================================

function closeChat() {

    sessionVersion++;

    clearInterval(refreshTimer);

    clearTimeout(typingTimer);

    clearTimeout(incomingTypingTimer);

    if (messageChannel) {

        db.removeChannel(messageChannel);

        messageChannel = null;
    }

    if (typingChannel) {

        db.removeChannel(typingChannel);

        typingChannel = null;
    }

    currentUser = null;

    messageHistory.clear();

    messages.replaceChildren();

    messageInput.value = "";

    messageInput.style.height = "auto";

    chatError.textContent = "";

    searchInput.value = "";

    searchResults = [];

    currentResult = 0;

    searchCount.textContent = "";

    searchPanel.hidden = true;

    typingIndicator.hidden = true;

    scrollButton.hidden = true;

    statusDot.classList.remove("connected");

    hasOlderMessages = false;

    loadingOlder = false;

    loginScreen.hidden = false;

    chatScreen.hidden = true;

    logoutButton.hidden = true;

    inviteStatus.textContent =
        "Open your private invitation to enter.";
}


// ========================================
// 27. LOGOUT
// ========================================

logoutButton.addEventListener(
    "click",
    async () => {

        const confirmed = window.confirm(
            "Log out of Bubble? You will need a new invitation to sign in again."
        );

        if (!confirmed) return;

        sendTypingStatus(false);

        closeChat();

        const { error } = await db.auth.signOut({

            scope: "local"

        });

        if (error) {

            loginError.textContent =
                "Sign-out failed. Your session may still be active.";
        }
    }
);


// ========================================
// 28. AUTHENTICATION STATE CHANGES
// ========================================

db.auth.onAuthStateChange((event, session) => {

    if (event === "SIGNED_OUT") {

        closeChat();
    }

    if (
        event === "SIGNED_IN" &&
        currentUser &&
        session?.user.id !== currentUser.id
    ) {

        closeChat();

        window.location.reload();
    }
});


// ========================================
// 29. REFRESH WHEN RETURNING TO BUBBLE
// ========================================

document.addEventListener(
    "visibilitychange",
    () => {

        if (
            !document.hidden &&
            currentUser
        ) {

            loadMessages(sessionVersion);
        }

        if (document.hidden) {

            sendTypingStatus(false);
        }
    }
);


// ========================================
// 30. START APPLICATION
// ========================================

initialiseApp();