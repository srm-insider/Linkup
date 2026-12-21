
const friends = [
    { id: 1, name: "A", username: "a" },
    { id: 2, name: "B", username: "b" },
    { id: 3, name: "C", username: "c" },
    { id: 4, name: "D", username: "d" }
];

const conversations = {
    1: [
        { text: "Hey! 👋", own: false, time: "10:30 AM" },
        { text: "Hello! How are you?", own: true, time: "10:31 AM" },
        { text: "Good, what about you?", own: false, time: "10:32 AM" }
    ],

    2: [
        { text: "What are you doing?", own: false, time: "11:15 AM" }
    ],

    3: [
        { text: "Hello!", own: false, time: "12:05 PM" }
    ],

    4: []
};

const friendList = document.getElementById("friend-list");
const search = document.getElementById("friend-search");
const messages = document.getElementById("messages");
const input = document.getElementById("message-input");
const send = document.getElementById("send-button");
const layout = document.getElementById("chat-layout");
const messageForm = document.getElementById("message-form");

let selected = null;
let attachment = null;


// Create attachment and emoji toolbar

const toolbar = document.createElement("div");

toolbar.className = "chat-tools";

toolbar.innerHTML = `
    <div class="attachment-preview" id="attachment-preview" hidden>
        <span id="attachment-name"></span>
        <button type="button" id="remove-attachment">
            Remove
        </button>
    </div>

    <div id="emoji-picker" class="emoji-picker" hidden></div>

    <div class="chat-tool-buttons">

        <button type="button"
                class="chat-tool"
                id="emoji-button"
                aria-label="Choose emoji"
                aria-expanded="false">
            😊
        </button>

        <button type="button"
                class="chat-tool"
                id="photo-button"
                aria-label="Attach photo">
            📷
        </button>

        <button type="button"
                class="chat-tool gif-button"
                id="gif-button"
                aria-label="Attach GIF">
            GIF
        </button>

        <input type="file"
               id="photo-upload"
               accept="image/jpeg,image/png,image/webp,image/gif"
               hidden>

        <input type="file"
               id="gif-upload"
               accept="image/gif"
               hidden>

    </div>

    <p id="attachment-error" role="alert" hidden></p>
`;

messageForm.before(toolbar);


const emojiButton = document.getElementById("emoji-button");
const photoButton = document.getElementById("photo-button");
const gifButton = document.getElementById("gif-button");

const emojiPicker = document.getElementById("emoji-picker");

const photoUpload = document.getElementById("photo-upload");
const gifUpload = document.getElementById("gif-upload");

const attachmentPreview =
    document.getElementById("attachment-preview");

const attachmentName =
    document.getElementById("attachment-name");

const attachmentError =
    document.getElementById("attachment-error");


// Emoji picker

const emojis = [
    "😀", "😁", "😂", "🤣", "😊", "😍",
    "😎", "😭", "😡", "😅", "🤔", "😴",
    "❤️", "💙", "🔥", "💀", "👀", "👍",
    "👎", "🙌", "👋", "🙏", "🎉", "💯",
    "✨", "🤝", "🤍", "💪", "🫡", "🥹"
];

emojis.forEach(emoji => {

    const button = document.createElement("button");

    button.type = "button";
    button.className = "emoji-option";
    button.textContent = emoji;

    button.addEventListener("click", () => {

        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;

        if (input.value.length - (end - start) + emoji.length > input.maxLength) {
            return;
        }

        input.setRangeText(emoji, start, end, "end");

        emojiPicker.hidden = true;

        emojiButton.setAttribute("aria-expanded", "false");

        input.focus();

    });

    emojiPicker.append(button);

});


emojiButton.addEventListener("click", () => {

    emojiPicker.hidden = !emojiPicker.hidden;

    emojiButton.setAttribute(
        "aria-expanded",
        String(!emojiPicker.hidden)
    );

});


// Photo and GIF selection

photoButton.addEventListener("click", () => {
    photoUpload.click();
});

gifButton.addEventListener("click", () => {
    gifUpload.click();
});


function showAttachmentError(message = "") {

    attachmentError.textContent = message;
    attachmentError.hidden = !message;

}


function selectAttachment(file) {

    if (!file || !selected) return;

    const allowedTypes = [
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif"
    ];

    if (!allowedTypes.includes(file.type)) {
        showAttachmentError("Please select a supported image.");
        return;
    }

    if (file.size > 10 * 1024 * 1024) {
        showAttachmentError("Image must be smaller than 10 MB.");
        return;
    }

    clearAttachment();

    attachment = {
        url: URL.createObjectURL(file),
        name: file.name,
        type: file.type
    };

    attachmentName.textContent = file.name;

    attachmentPreview.hidden = false;

    input.required = false;

    showAttachmentError();

}


photoUpload.addEventListener("change", () => {
    selectAttachment(photoUpload.files[0]);
    photoUpload.value = "";
});

gifUpload.addEventListener("change", () => {
    selectAttachment(gifUpload.files[0]);
    gifUpload.value = "";
});


function clearAttachment() {

    if (attachment) {
        URL.revokeObjectURL(attachment.url);
    }

    attachment = null;

    attachmentPreview.hidden = true;

    input.required = true;

    showAttachmentError();

}


document.getElementById("remove-attachment")
    .addEventListener("click", clearAttachment);


// Empty state

function emptyState(text) {

    const element = document.createElement("p");

    element.className = "chat-empty";
    element.textContent = text;

    return element;

}


// Display friends

function renderFriends() {

    const query = search.value.trim().toLowerCase();

    friendList.replaceChildren();

    const filtered = friends.filter(friend =>
        (friend.name + " " + friend.username)
            .toLowerCase()
            .includes(query)
    );

    if (!filtered.length) {

        friendList.append(
            emptyState("No matching friends.")
        );

        return;

    }

    filtered.forEach(friend => {

        const button = document.createElement("button");

        button.type = "button";
        button.className = "chat-friend";

        button.setAttribute(
            "aria-pressed",
            String(selected?.id === friend.id)
        );

        const avatar = document.createElement("span");

        avatar.className = "chat-avatar";
        avatar.textContent = friend.name.charAt(0);

        const info = document.createElement("span");

        info.className = "chat-person";

        const name = document.createElement("strong");

        name.textContent = friend.name;

        const preview = document.createElement("p");

        const last = conversations[friend.id].at(-1);

        if (last) {

            let previewText = last.text;

            if (last.attachment) {
                previewText =
                    last.attachment.type === "image/gif"
                        ? "GIF"
                        : "📷 Photo";
            }

            preview.textContent =
                (last.own ? "You: " : "") + previewText;

        } else {

            preview.textContent = "Start a conversation";

        }

        info.append(name, preview);

        button.append(avatar, info);

        button.addEventListener("click", () => {
            openChat(friend);
        });

        friendList.append(button);

    });

}


// Display message bubbles

function renderMessages() {

    messages.replaceChildren();

    if (!selected) {

        messages.append(
            emptyState("Choose a friend to start chatting.")
        );

        return;

    }

    const chat = conversations[selected.id];

    if (!chat.length) {

        messages.append(
            emptyState("No messages yet. Say hello!")
        );

        return;

    }

    chat.forEach(message => {

        const bubble = document.createElement("div");

        bubble.className =
            "chat-bubble" + (message.own ? " sent" : "");

        // Display photo or GIF

        if (message.attachment) {

            const image = document.createElement("img");

            image.src = message.attachment.url;
            image.alt = message.attachment.name;
            image.className = "chat-media";

            image.addEventListener("load", () => {
                messages.scrollTop = messages.scrollHeight;
            });

            bubble.append(image);

        }

        // Display message text

        if (message.text) {

            const text = document.createElement("p");

            text.textContent = message.text;

            bubble.append(text);

        }

        const time = document.createElement("time");

        time.textContent = message.time;

        bubble.append(time);

        messages.append(bubble);

    });

    messages.scrollTop = messages.scrollHeight;

}


// Enable or disable chat controls

function updateControls() {

    const disabled = !selected;

    input.disabled = disabled;
    send.disabled = disabled;
    emojiButton.disabled = disabled;
    photoButton.disabled = disabled;
    gifButton.disabled = disabled;

}


// Open a conversation

function openChat(friend) {

    clearAttachment();

    selected = friend;

    document.getElementById("friend-name").textContent =
        friend.name;

    document.getElementById("friend-username").textContent =
        "@" + friend.username;

    document.getElementById("header-avatar").textContent =
        friend.name.charAt(0);

    layout.classList.add("conversation-open");

    input.value = "";

    emojiPicker.hidden = true;

    emojiButton.setAttribute("aria-expanded", "false");

    updateControls();
    renderFriends();
    renderMessages();

}


// Return to friends list

function closeChat() {

    clearAttachment();

    selected = null;

    layout.classList.remove("conversation-open");

    document.getElementById("friend-name").textContent =
        "Select a friend";

    document.getElementById("friend-username").textContent =
        "Start a conversation";

    document.getElementById("header-avatar").textContent =
        "?";

    input.value = "";

    emojiPicker.hidden = true;

    emojiButton.setAttribute("aria-expanded", "false");

    updateControls();
    renderFriends();
    renderMessages();

    search.focus();

}


// Send message

messageForm.addEventListener("submit", event => {

    event.preventDefault();

    const text = input.value.trim();

    if (!selected || (!text && !attachment)) {
        return;
    }

    const time = new Date().toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit"
    });

    conversations[selected.id].push({

        text: text,
        own: true,
        time: time,
        attachment: attachment

    });

    // Keep the attachment URL for the sent message.

    attachment = null;

    attachmentPreview.hidden = true;

    input.required = true;

    input.value = "";

    emojiPicker.hidden = true;

    emojiButton.setAttribute("aria-expanded", "false");

    showAttachmentError();

    renderMessages();

    renderFriends();

    input.focus();

});


// Other event listeners

search.addEventListener("input", renderFriends);

document.getElementById("chat-back")
    .addEventListener("click", closeChat);


// Initialize chat

if (window.matchMedia("(max-width: 600px)").matches) {

    renderFriends();

    updateControls();

} else {

    openChat(friends[0]);

}
