const API = "";

let token = localStorage.getItem("naivora_token");
let currentConversation = null;

const $ = id => document.getElementById(id);

async function api(path, options = {}) {
    const response = await fetch(API + path, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...options.headers
        }
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || "Something went wrong.");
    }

    return data;
}

async function authenticate() {
    if (!token) {
        const register = confirm(
            "Welcome to NAIVORA!\n\nPress OK to create an account.\nPress Cancel to log in."
        );

        const displayName = register
            ? prompt("Enter your display name:")
            : null;

        const email = prompt("Enter your email address:");
        const password = prompt("Enter your password:");

        if (!email || !password || (register && !displayName)) {
            alert("Please provide all required details.");
            return false;
        }

        try {
            const data = await api(
                register ? "/api/auth/register" : "/api/auth/login",
                {
                    method: "POST",
                    body: JSON.stringify({
                        ...(register ? { displayName } : {}),
                        email,
                        password
                    })
                }
            );

            token = data.token;
            localStorage.setItem("naivora_token", token);
        } catch (error) {
            alert(error.message);
            return false;
        }
    }

    try {
        await api("/api/auth/me");
        return true;
    } catch (error) {
        token = null;
        localStorage.removeItem("naivora_token");
        alert("Your session has expired. Please reload and log in again.");
        return false;
    }
}

function addMessage(content, role) {
    $("welcomeScreen").style.display = "none";

    const message = document.createElement("div");
    message.className = "message " +
        (role === "user" ? "user-message" : "assistant-message");
    message.textContent = content;

    $("messages").appendChild(message);
    $("messages").scrollTop = $("messages").scrollHeight;
}

function clearMessages() {
    $("messages").innerHTML = "";
    $("welcomeScreen").style.display = "block";
}

async function loadConversations() {
    try {
        const data = await api("/api/conversations");
        const list = $("chatList");
        list.innerHTML = "";

        data.conversations.forEach(conversation => {
            const item = document.createElement("div");
            item.className = "chat-item";

            const title = document.createElement("span");
            title.className = "chat-title";
            title.textContent = conversation.title;

            title.addEventListener("click", () => {
                openConversation(conversation.id);
            });

            const rename = document.createElement("button");
            rename.textContent = "✎";
            rename.title = "Rename conversation";

            rename.addEventListener("click", async () => {
                const newTitle = prompt(
                    "Enter a new conversation title:",
                    conversation.title
                );

                if (!newTitle || !newTitle.trim()) return;

                try {
                    await api(`/api/conversations/${conversation.id}`, {
                        method: "PATCH",
                        body: JSON.stringify({ title: newTitle.trim() })
                    });
                    await loadConversations();
                } catch (error) {
                    alert(error.message);
                }
            });

            const remove = document.createElement("button");
            remove.textContent = "×";
            remove.title = "Delete conversation";

            remove.addEventListener("click", async () => {
                if (!confirm("Delete this conversation permanently?")) return;

                try {
                    await api(`/api/conversations/${conversation.id}`, {
                        method: "DELETE"
                    });

                    if (currentConversation === conversation.id) {
                        currentConversation = null;
                        clearMessages();
                    }

                    await loadConversations();
                } catch (error) {
                    alert(error.message);
                }
            });

            item.append(title, rename, remove);
            list.appendChild(item);
        });
    } catch (error) {
        alert("Could not load chats: " + error.message);
    }
}

async function newConversation() {
    try {
        const data = await api("/api/conversations", {
            method: "POST",
            body: JSON.stringify({ title: "New conversation" })
        });

        currentConversation = data.conversation.id;
        clearMessages();
        $("sidebar").classList.remove("open");

        await loadConversations();
        $("messageInput").focus();
    } catch (error) {
        alert(error.message);
    }
}

async function openConversation(id) {
    try {
        const data = await api(`/api/conversations/${id}`);

        currentConversation = id;
        $("messages").innerHTML = "";
        $("welcomeScreen").style.display = "none";

        if (!data.messages.length) {
            $("welcomeScreen").style.display = "block";
        } else {
            data.messages.forEach(message => {
                addMessage(message.content, message.role);
            });
        }

        $("sidebar").classList.remove("open");
    } catch (error) {
        alert(error.message);
    }
}

async function sendMessage() {
    const input = $("messageInput");
    const message = input.value.trim();

    if (!message) return;

    if (!currentConversation) {
        await newConversation();
        if (!currentConversation) return;
    }

    input.value = "";
    addMessage(message, "user");

    $("sendBtn").disabled = true;

    try {
        const data = await api("/api/chat", {
            method: "POST",
            body: JSON.stringify({
                message,
                conversationId: currentConversation
            })
        });

        const reply =
            data.reply ||
            data.response ||
            data.message?.content ||
            data.message ||
            "The AI provider did not return a response.";

        addMessage(
            typeof reply === "string" ? reply : JSON.stringify(reply),
            "assistant"
        );

        await loadConversations();
    } catch (error) {
        addMessage(
            "NAIVORA could not generate a response yet: " + error.message,
            "assistant"
        );
    } finally {
        $("sendBtn").disabled = false;
    }
}

$("sidebarBtn").onclick = () => {
    $("sidebar").classList.toggle("open");
};

$("newChatBtn").onclick = newConversation;
$("sidebarNewChat").onclick = newConversation;
$("sendBtn").onclick = sendMessage;

$("messageInput").addEventListener("keydown", event => {
    if (event.key === "Enter") sendMessage();
});

$("searchChats").addEventListener("input", async event => {
    const query = event.target.value.trim();

    try {
        const data = await api(
            "/api/conversations?q=" + encodeURIComponent(query)
        );

        const list = $("chatList");
        list.innerHTML = "";

        data.conversations.forEach(conversation => {
            const item = document.createElement("div");
            item.className = "chat-item";

            const title = document.createElement("span");
            title.className = "chat-title";
            title.textContent = conversation.title;
            title.onclick = () => openConversation(conversation.id);

            item.appendChild(title);
            list.appendChild(item);
        });
    } catch (error) {
        console.error(error);
    }
});

$("moreBtn").onclick = () => {
    $("upgradeModal").classList.add("show");
};

$("closeUpgrade").onclick = () => {
    $("upgradeModal").classList.remove("show");
};

$("upgradeBtn").onclick = () => {
    alert("NAIVORA Pro plans are not available yet.");
};

$("refreshBtn").onclick = () => location.reload();

$("topMenuBtn").onclick = async () => {
    if (confirm("Log out of NAIVORA?")) {
        try {
            await api("/api/auth/logout", { method: "POST" });
        } catch (error) {
            console.error("Server logout failed:", error.message);
        } finally {
            token = null;
            localStorage.removeItem("naivora_token");
            location.reload();
        }
    }
};

$("uploadBtn").onclick = () => {
    alert("File uploads are coming soon.");
};

$("attachBtn").onclick = () => {
    alert("Attachments are coming soon.");
};

$("micBtn").onclick = () => {
    alert("Voice input is coming soon.");
};

async function startApp() {
    if (await authenticate()) {
        await loadConversations();
    }
}

startApp();
