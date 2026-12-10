// Read receipts for direct and group messages.
//
//   🕓 sending   ✓ sent   ✓✓ (grey) seen by some   ✓✓ (blue) seen by everyone
//
// "Seen" means: that member's last view of the chat (ChannelMember.last_viewed_at,
// kept by Mattermost itself) is at or after the message. The values come from the
// plugin server (GET /status; the core API hides them for other users); a live push from the plugin server
// (custom_<id>_viewed) updates them the moment someone views the chat in the web or
// desktop app, and a light refresh every 15 s catches views from the mobile app.

const PLUGIN_ID = 'com.pharamila.readreceipts';
const EVENT = `custom_${PLUGIN_ID}_viewed`;
const React = window.React;

const STALE_MS = 30000; // refetch a chat's members when older than this
const POLL_MS = 15000; // refresh the open chat while one of my messages is not fully seen

let store = null;

// ---------------------------------------------------------------- REST helpers

function csrfToken() {
    const m = document.cookie.match(/(?:^|;\s*)MMCSRF=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
}

function basePath() {
    const b = window.basename || '';
    return b.endsWith('/') ? b.slice(0, -1) : b;
}

async function request(method, path, body) {
    const headers = {'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': csrfToken()};
    if (body) {
        headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(basePath() + path, {method, headers, credentials: 'include', body: body ? JSON.stringify(body) : undefined});
    if (!res.ok) {
        throw new Error('HTTP ' + res.status);
    }
    return res.json();
}

// ------------------------------------------------- last_viewed_at per chat member

const viewed = new Map(); // channelId -> {fetchedAt, users: {userId: last_viewed_at}}
const inflight = new Map();
const listeners = new Set();

function emit() {
    listeners.forEach((fn) => fn());
}

function refresh(channelId) {
    if (inflight.has(channelId)) {
        return inflight.get(channelId);
    }
    const job = request('GET', `/plugins/${PLUGIN_ID}/status?channel_id=${channelId}`).
        then((byUser) => {
            const prev = viewed.get(channelId);
            const users = {...(prev ? prev.users : {})};
            for (const [userId, lv] of Object.entries(byUser)) {
                users[userId] = Math.max(users[userId] || 0, lv || 0);
            }
            viewed.set(channelId, {fetchedAt: Date.now(), users});
            emit();
        }).
        catch(() => { /* keep what we have; the next refresh retries */ }).
        finally(() => inflight.delete(channelId));
    inflight.set(channelId, job);
    return job;
}

function ensure(channelId) {
    const entry = viewed.get(channelId);
    if (!entry || Date.now() - entry.fetchedAt > STALE_MS) {
        refresh(channelId);
    }
}

function onViewedEvent(msg) {
    const d = (msg && msg.data) || {};
    if (!d.channel_id || !d.user_id) {
        return;
    }
    const entry = viewed.get(d.channel_id) || {fetchedAt: 0, users: {}};
    const lv = Number(d.last_viewed_at) || 0;
    if (lv > (entry.users[d.user_id] || 0)) {
        entry.users[d.user_id] = lv;
        viewed.set(d.channel_id, entry);
        emit();
    }
}

// ------------------------------------------------------------- redux helpers

const state = () => store.getState();
const me = (s) => s.entities.users.currentUserId;
const channelOf = (s, id) => s.entities.channels.channels[id];
const isChat = (ch) => Boolean(ch) && (ch.type === 'D' || ch.type === 'G');

function isFarsi(s) {
    const u = s.entities.users.profiles[me(s)];
    return Boolean(u && u.locale === 'fa');
}

function displayName(s, userId) {
    const u = s.entities.users.profiles[userId];
    if (!u) {
        return userId.slice(0, 6);
    }
    return u.nickname || [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username;
}

function fmtTime(ts, fa) {
    const d = new Date(ts);
    const opts = {hour: '2-digit', minute: '2-digit'};
    const locale = fa ? 'fa-IR' : undefined;
    const sameDay = d.toDateString() === new Date().toDateString();
    return sameDay ? d.toLocaleTimeString(locale, opts) : d.toLocaleString(locale, {...opts, month: 'short', day: 'numeric'});
}

// Everything the tick needs, as plain data plus a key for cheap change detection.
function receiptFor(postId) {
    const s = state();
    const post = s.entities.posts.posts[postId];
    const myId = me(s);
    if (!post || post.user_id !== myId || post.state === 'DELETED' || post.failed || (post.type && post.type.startsWith('system_'))) {
        return null;
    }
    const ch = channelOf(s, post.channel_id);
    if (!isChat(ch)) {
        return null;
    }
    if (post.pending_post_id && post.id === post.pending_post_id) {
        return {key: 'pending', status: 'pending', channelId: ch.id};
    }

    const entry = viewed.get(ch.id);
    let others;
    if (ch.type === 'D') {
        const other = ch.name.split('__').find((id) => id !== myId) || myId; // DM with myself: other === me
        others = [other];
    } else {
        others = entry ? Object.keys(entry.users).filter((id) => id !== myId) : [];
    }
    const users = entry ? entry.users : {};
    const seen = others.filter((id) => (users[id] || 0) >= post.create_at);
    let status = 'sent';
    if (others.length && seen.length === others.length) {
        status = 'all';
    } else if (seen.length) {
        status = 'some';
    }
    const key = [status, seen.length, others.length, ...others.map((id) => users[id] || 0)].join('|');
    return {key, status, channelId: ch.id, others, seen, users, createAt: post.create_at, isGroup: ch.type === 'G'};
}

// Re-render only when this post's receipt actually changes.
function useReceipt(postId) {
    const [, force] = React.useReducer((x) => x + 1, 0);
    const current = receiptFor(postId);
    const lastKey = React.useRef(current && current.key);
    lastKey.current = current && current.key;

    React.useEffect(() => {
        const check = () => {
            const r = receiptFor(postId);
            if ((r && r.key) !== lastKey.current) {
                force();
            }
        };
        const unsubscribe = store.subscribe(check);
        listeners.add(check);
        return () => {
            unsubscribe();
            listeners.delete(check);
        };
    }, [postId]);

    const channelId = current && current.channelId;
    React.useEffect(() => {
        if (channelId) {
            ensure(channelId);
        }
    }, [channelId]);

    return current;
}

// ----------------------------------------------------------------- the tick

const Check = ({double}) => (
    <svg
        width={double ? 18 : 12}
        height='12'
        viewBox={double ? '0 0 18 12' : '0 0 12 12'}
        aria-hidden='true'
    >
        <path
            d='M1.5 6.5l3 3 6-7'
            fill='none'
            stroke='currentColor'
            strokeWidth='1.6'
            strokeLinecap='round'
            strokeLinejoin='round'
        />
        {double && (
            <path
                d='M7.2 7.2l2.3 2.3 6-7'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.6'
                strokeLinecap='round'
                strokeLinejoin='round'
            />
        )}
    </svg>
);

const Clock = () => (
    <svg
        width='12'
        height='12'
        viewBox='0 0 12 12'
        aria-hidden='true'
    >
        <circle
            cx='6'
            cy='6'
            r='4.6'
            fill='none'
            stroke='currentColor'
            strokeWidth='1.3'
        />
        <path
            d='M6 3.6V6l1.6 1.2'
            fill='none'
            stroke='currentColor'
            strokeWidth='1.3'
            strokeLinecap='round'
        />
    </svg>
);

function tooltip(r, s) {
    const fa = isFarsi(s);
    if (r.status === 'pending') {
        return fa ? 'در حال ارسال…' : 'Sending…';
    }
    const lines = [];
    if (r.isGroup) {
        lines.push(fa ? `دیده‌شده توسط ${r.seen.length} از ${r.others.length} نفر` : `Seen by ${r.seen.length} of ${r.others.length}`);
    } else {
        lines.push(r.status === 'all' ? (fa ? 'دیده شد' : 'Seen') : (fa ? 'ارسال شد، هنوز دیده نشده' : 'Sent, not seen yet'));
    }
    for (const id of r.others) {
        const lv = r.users[id] || 0;
        const ok = lv >= r.createAt;
        let line = `${ok ? '✓✓' : '✓'} ${displayName(s, id)}`;
        if (ok) {
            line += fa ? ` — آخرین بازدید ${fmtTime(lv, fa)}` : ` — last viewed ${fmtTime(lv, fa)}`;
        } else {
            line += fa ? ' — هنوز ندیده' : ' — not seen yet';
        }
        lines.push(line);
    }
    return lines.join('\n');
}

function Receipt({postId}) {
    const r = useReceipt(postId);
    if (!r) {
        return null;
    }
    const s = state();
    let label;
    if (r.status === 'pending') {
        label = <Clock/>;
    } else if (r.isGroup && r.status === 'some') {
        label = <><Check double={true}/><span className='rr-count'>{r.seen.length}</span></>;
    } else {
        label = <Check double={r.status !== 'sent'}/>;
    }
    return (
        <div className='rr-row'>
            <span
                className={'rr-tick rr-' + r.status}
                title={tooltip(r, s)}
            >
                {label}
            </span>
        </div>
    );
}

const css = `
.rr-row{direction:ltr;display:flex;justify-content:flex-end;height:14px;margin-top:-2px;line-height:14px;pointer-events:none}
.rr-tick{display:inline-flex;align-items:center;gap:2px;pointer-events:auto;cursor:default;color:rgba(var(--center-channel-color-rgb),.45)}
.rr-tick.rr-all{color:var(--link-color,#1c58d9)}
.rr-count{font-size:10px;font-weight:600}
`;

// ------------------------------------------------- reporting my own views

// When my last view of the open chat moves forward, ask the plugin server to tell the
// other members (it broadcasts the value Mattermost stored, not ours).
function watchMyViews() {
    let lastChannel = '';
    let lastViewed = 0;
    const sentAt = new Map();

    store.subscribe(() => {
        const s = state();
        const channelId = s.entities.channels.currentChannelId;
        const member = s.entities.channels.myMembers[channelId];
        if (!channelId || !member || !isChat(channelOf(s, channelId))) {
            return;
        }
        const lv = member.last_viewed_at || 0;
        if (channelId === lastChannel && lv <= lastViewed) {
            return;
        }
        lastChannel = channelId;
        lastViewed = lv;
        const now = Date.now();
        if (now - (sentAt.get(channelId) || 0) < 1500) {
            return;
        }
        sentAt.set(channelId, now);
        setTimeout(() => {
            request('POST', `/plugins/${PLUGIN_ID}/viewed`, {channel_id: channelId, since: lv}).catch(() => {});
        }, 400);
    });
}

// While I look at a chat whose newest message of mine is not seen by everyone,
// refresh its members now and then (picks up views from the mobile app).
function pollOpenChat() {
    const tick = () => {
        if (document.visibilityState !== 'visible') {
            return;
        }
        const s = state();
        const channelId = s.entities.channels.currentChannelId;
        const ch = channelOf(s, channelId);
        if (!isChat(ch)) {
            return;
        }
        const blocks = s.entities.posts.postsInChannel[channelId] || [];
        const recent = blocks.find((b) => b.recent) || blocks[0];
        const latestMine = recent && recent.order ? recent.order.map((id) => s.entities.posts.posts[id]).find((p) => p && p.user_id === me(s)) : null;
        if (!latestMine) {
            return;
        }
        const r = receiptFor(latestMine.id);
        if (r && r.status !== 'all' && r.status !== 'pending') {
            refresh(channelId);
        }
    };
    setInterval(tick, POLL_MS);
    window.addEventListener('focus', () => {
        const id = state().entities.channels.currentChannelId;
        if (isChat(channelOf(state(), id))) {
            refresh(id);
        }
    });
}

class Plugin {
    initialize(registry, reduxStore) {
        store = reduxStore;
        if (!document.getElementById('rr-style')) {
            const tag = document.createElement('style');
            tag.id = 'rr-style';
            tag.textContent = css;
            document.head.appendChild(tag);
        }
        registry.registerPostMessageAttachmentComponent(Receipt);
        registry.registerWebSocketEventHandler(EVENT, onViewedEvent);
        registry.registerReconnectHandler(() => {
            viewed.forEach((entry) => {
                entry.fetchedAt = 0;
            });
            const id = state().entities.channels.currentChannelId;
            if (viewed.has(id)) {
                refresh(id);
            }
        });
        watchMyViews();
        pollOpenChat();
    }
}

window.registerPlugin(PLUGIN_ID, new Plugin());
