const crypto = require("node:crypto");
const fs = require("node:fs");

const eventsUrl =
    "https://ratulxadia-playz-cats-event.hf.space/api/events";

const firebaseRemoteConfigUrl =
    "https://firebaseremoteconfig.googleapis.com/v1/projects/459539398637/namespaces/firebase:fetch";

const firebaseApiKey =
    process.env.LIVXOW_FIREBASE_API_KEY ||
    "AIzaSyBIfjXqlm2QLLctnTUQUNK9j9Kf2ybS7yw";

const fallbackApiUrl =
    "https://sohaidoegeve2.shop/";

const livxowCrypto = {
    key: "M8mkKlNL75K4nl15",
    iv: "kN7m5Kl1pN5nk4xK",
    shuffledAlphabet:
        "fFgGjJkKaApPbBmMoOzZeEnNcCdDrRqQtTvVuUxXhHiIwWyYlLsS",
    standardAlphabet:
        "aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ"
};

const fetchHeaders = {
    "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*"
};

function normalizeBaseUrl(value) {
    const url = new URL(String(value).trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error("LivXow API URL must use HTTP or HTTPS.");
    }

    url.pathname = `${url.pathname.replace(/\/+$/, "")}/`;
    url.search = "";
    url.hash = "";
    return url.toString();
}

async function resolveLivXowBaseUrl() {
    if (process.env.LIVXOW_API_URL) {
        return normalizeBaseUrl(process.env.LIVXOW_API_URL);
    }

    try {
        const response = await fetch(firebaseRemoteConfigUrl, {
            method: "POST",
            headers: {
                ...fetchHeaders,
                "Content-Type": "application/json",
                "X-Android-Package": "com.livxow.tv",
                "X-Goog-Api-Key": firebaseApiKey,
                "X-Google-GFE-Can-Retry": "yes"
            },
            body: JSON.stringify({
                appVersion: "2.3",
                timeZone: "Asia/Calcutta",
                appInstanceIdToken: "",
                languageCode: "en-IN",
                appBuild: "5",
                appInstanceId: "e8oXwurwSlyewCIEp8rdgs",
                countryCode: "IN",
                analyticsUserProperties: {},
                appId: "1:459539398637:android:96270124df48971af131e4",
                platformVersion: "33",
                sdkVersion: "23.1.0",
                packageName: "com.livxow.tv"
            }),
            signal: AbortSignal.timeout(15000)
        });

        if (!response.ok) {
            throw new Error(`Remote Config returned HTTP ${response.status}.`);
        }

        const config = await response.json();
        const apiUrl = config?.entries?.api_url;
        if (typeof apiUrl === "string" && apiUrl.trim()) {
            return normalizeBaseUrl(apiUrl);
        }

        throw new Error("Remote Config did not provide entries.api_url.");
    } catch (error) {
        console.warn(
            `Could not resolve LivXow API URL from Firebase Remote Config: ${error.message}`
        );
        console.warn(`Using documented fallback API host: ${new URL(fallbackApiUrl).host}`);
        return fallbackApiUrl;
    }
}

function decryptLivXowResponse(responseBody) {
    const body = String(responseBody || "").trim();
    if (body.startsWith("{") || body.startsWith("[")) {
        return body;
    }

    const translation = new Map(
        [...livxowCrypto.shuffledAlphabet].map((character, index) => [
            character,
            livxowCrypto.standardAlphabet[index]
        ])
    );
    const substituted = [...body]
        .map(character => translation.get(character) || character)
        .join("");
    const padded = substituted +
        "=".repeat((4 - substituted.length % 4) % 4);
    const encrypted = Buffer.from(padded, "base64");

    if (!encrypted.length || encrypted.length % 16 !== 0) {
        throw new Error("LivXow response is neither JSON nor valid encrypted data.");
    }

    const decipher = crypto.createDecipheriv(
        "aes-128-cbc",
        Buffer.from(livxowCrypto.key, "utf8"),
        Buffer.from(livxowCrypto.iv, "utf8")
    );

    return Buffer.concat([
        decipher.update(encrypted),
        decipher.final()
    ]).toString("utf8").trim();
}

function parseJsonValue(value) {
    if (typeof value !== "string") {
        return value;
    }

    return JSON.parse(value);
}

function getStreamRecords(payload) {
    if (Array.isArray(payload)) {
        return payload;
    }

    if (!payload || typeof payload !== "object") {
        return [];
    }

    for (const field of ["streamUrls", "streams", "data"]) {
        if (Array.isArray(payload[field])) {
            return payload[field];
        }
    }

    return [];
}

function normalizeStreamRecord(record) {
    try {
        let value = parseJsonValue(record);
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            return null;
        }

        if (value.channel !== undefined) {
            value = parseJsonValue(value.channel);
        } else if (value.stream !== undefined) {
            value = parseJsonValue(value.stream);
        }

        return value && typeof value === "object" && !Array.isArray(value)
            ? value
            : null;
    } catch (error) {
        if (error instanceof SyntaxError) {
            return null;
        }
        throw error;
    }
}

function getStreamPath(event) {
    if (!event?.links) {
        return null;
    }

    let path = String(event.links).trim();
    if (/^https?:\/\//i.test(path)) {
        path = new URL(path).pathname;
    }

    path = path
        .split(/[?#]/, 1)[0]
        .replace(/^\/+/, "")
        .replace(/\.txt$/i, "");

    const segments = path.split("/");
    if (
        !path ||
        segments.some(segment =>
            !segment || segment === "." || segment === ".."
        )
    ) {
        return null;
    }

    return `${path}.txt`;
}

async function fetchEventStreams(baseUrl, event) {
    const path = getStreamPath(event);
    if (!path) {
        return { records: [], requested: false };
    }

    try {
        const response = await fetch(new URL(path, baseUrl), {
            headers: fetchHeaders,
            signal: AbortSignal.timeout(20000)
        });

        if (!response.ok) {
            console.warn(
                `LivXow stream file returned HTTP ${response.status} for ${event.eventName || "event"}.`
            );
            return { records: [], requested: true };
        }

        const body = await response.text();
        if (!body.trim()) {
            return { records: [], requested: true };
        }

        const decrypted = decryptLivXowResponse(body);
        const payload = JSON.parse(decrypted);
        const records = getStreamRecords(payload)
            .map(normalizeStreamRecord)
            .filter(Boolean);

        return { records, requested: true };
    } catch (error) {
        console.warn(
            `Could not read LivXow stream data for ${event.eventName || "event"}: ${error.message}`
        );
        return { records: [], requested: true };
    }
}

async function mapWithConcurrency(items, concurrency, callback) {
    const results = new Array(items.length);
    let nextIndex = 0;

    async function worker() {
        while (nextIndex < items.length) {
            const index = nextIndex++;
            results[index] = await callback(items[index]);
        }
    }

    await Promise.all(
        Array.from(
            { length: Math.min(concurrency, items.length) },
            () => worker()
        )
    );

    return results;
}

function parseDateTime(dateString, timeString) {
    if (!dateString || !timeString) {
        return null;
    }

    const dateParts = String(dateString).trim().split("/");
    const timeParts = String(timeString).trim().split(":");
    if (dateParts.length !== 3 || timeParts.length < 2) {
        return null;
    }

    const [day, month, year] = dateParts;
    const [hour, minute, second = "00"] = timeParts;
    const result = new Date(
        `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` +
        `T${hour.padStart(2, "0")}:${minute.padStart(2, "0")}:${second.padStart(2, "0")}Z`
    );

    return Number.isNaN(result.getTime()) ? null : result;
}

function escapeM3U(value) {
    return String(value || "")
        .replace(/"/g, "'")
        .replace(/\r?\n/g, " ")
        .trim();
}

function getStreamUrl(stream) {
    const value = String(
        stream.url || stream.stream_url || stream.link || ""
    ).trim();
    if (!/^https?:\/\//i.test(value)) {
        return "";
    }
    return value;
}

function getEventDisplayName(event) {
    const teamA = String(event.teamAName || "").trim();
    const teamB = String(event.teamBName || "").trim();
    const name = String(event.eventName || "").trim();

    if (teamA && teamB && teamA.toLowerCase() !== teamB.toLowerCase()) {
        return name ? `${name} (${teamA} vs ${teamB})` : `${teamA} vs ${teamB}`;
    }

    return name || teamA || teamB || "Unknown Event";
}

function formatXmltvTime(date) {
    const pad = value => String(value).padStart(2, "0");
    return (
        `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}` +
        `${pad(date.getUTCDate())}${pad(date.getUTCHours())}` +
        `${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())} +0000`
    );
}

function escapeXml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

function getChannelId(event, eventName) {
    const key = [
        eventName,
        event.date,
        event.time,
        event.end_date,
        event.end_time
    ]
        .map(value => String(value || ""))
        .join("|");
    const hash = crypto.createHash("sha1").update(key).digest("hex");
    return `livxow-${hash.slice(0, 12)}`;
}

function normalizeHeaderName(name) {
    return String(name)
        .replace(/user-agent/gi, "User-Agent")
        .replace(/referer/gi, "Referer")
        .replace(/origin/gi, "Origin")
        .replace(/cookie/gi, "Cookie");
}

function formatStreamHeaders(stream, streamUrl) {
    let url = String(streamUrl);
    let headersFromUrl = "";

    if (url.includes("|")) {
        [url, headersFromUrl] = url.split("|", 2);
    }

    const explicitHeaders =
        stream.headers && typeof stream.headers === "object"
            ? Object.entries(stream.headers)
                .filter(([, value]) => value != null && String(value).trim())
                .map(([name, value]) => `${name}=${value}`)
                .join("&")
            : "";

    const headers = [headersFromUrl, explicitHeaders]
        .filter(Boolean)
        .join("&")
        .split("&")
        .filter(Boolean)
        .map(header => {
            const separator = header.indexOf("=");
            if (separator < 0) {
                return normalizeHeaderName(header);
            }
            return `${normalizeHeaderName(header.slice(0, separator))}=${header.slice(separator + 1)}`;
        })
        .join("&");

    return {
        url: headers ? `${url}|${headers}` : url,
        headers
    };
}

async function fetchEventsFromBaseUrl(baseUrl) {
    const response = await fetch(new URL("events.txt", baseUrl), {
        headers: fetchHeaders,
        signal: AbortSignal.timeout(20000)
    });

    if (!response.ok) {
        throw new Error(`LivXow events.txt returned HTTP ${response.status}.`);
    }

    const body = await response.text();
    if (!body.trim()) {
        throw new Error("LivXow events.txt was empty.");
    }

    const eventsData = JSON.parse(decryptLivXowResponse(body));
    if (!Array.isArray(eventsData)) {
        throw new Error("LivXow events.txt did not return an array.");
    }

    return eventsData;
}

async function fetchEvents(baseUrl) {
    try {
        const eventsData = await fetchEventsFromBaseUrl(baseUrl);
        console.log(`LivXow events.txt returned ${eventsData.length} items.`);
        return eventsData;
    } catch (error) {
        console.warn(`Could not read events from LivXow API host: ${error.message}`);
    }

    console.log(`Trying fallback events API: ${new URL(eventsUrl).host}`);
    const eventsResponse = await fetch(eventsUrl, {
        headers: fetchHeaders,
        signal: AbortSignal.timeout(20000)
    });

    if (!eventsResponse.ok) {
        throw new Error(
            `Events API returned ${eventsResponse.status} ${eventsResponse.statusText}.`
        );
    }

    const eventsData = await eventsResponse.json();
    if (!Array.isArray(eventsData)) {
        throw new Error("Events API did not return an array.");
    }

    console.log(`Events API returned ${eventsData.length} items.`);
    return eventsData;
}

async function generateM3U() {
    try {
        console.log("================================");
        console.log("Starting M3U generation");
        console.log("================================");
        console.log("");
        console.log("Resolving the LivXow API and fetching event data...");

        const apiBaseUrl = await resolveLivXowBaseUrl();
        console.log(`LivXow API host: ${new URL(apiBaseUrl).host}`);
        const eventsData = await fetchEvents(apiBaseUrl);

        const now = new Date();
        const counters = {
            totalEvents: 0,
            invalidItems: 0,
            hiddenEvents: 0,
            invalidEvents: 0,
            expiredEvents: 0,
            futureEvents: 0,
            missingLinks: 0,
            streamFilesFetched: 0,
            streamFilesFailed: 0,
            streamRecords: 0,
            generatedStreams: 0
        };

        const eligibleEvents = [];
        for (const item of eventsData) {
            let event = item?.event ?? item;
            if (typeof event === "string") {
                try {
                    event = JSON.parse(event);
                } catch (error) {
                    if (!(error instanceof SyntaxError)) {
                        throw error;
                    }
                }
            }

            if (!event || typeof event !== "object" || Array.isArray(event)) {
                counters.invalidItems++;
                continue;
            }

            counters.totalEvents++;
            const eventName = getEventDisplayName(event);

            if (event.visible === false) {
                counters.hiddenEvents++;
                continue;
            }

            const start = parseDateTime(event.date, event.time);
            const end = parseDateTime(
                event.end_date || event.date,
                event.end_time || event.time
            );
            if (!start || !end) {
                counters.invalidEvents++;
                console.warn(`Skipping event with invalid date/time: ${eventName}`);
                continue;
            }
            if (end <= now) {
                counters.expiredEvents++;
                continue;
            }
            if (start > now) {
                counters.futureEvents++;
                continue;
            }
            if (!getStreamPath(event)) {
                counters.missingLinks++;
                console.warn(`Event has no LivXow stream path: ${eventName}`);
                continue;
            }

            eligibleEvents.push({ event, eventName, start, end });
        }

        const fetchedEvents = await mapWithConcurrency(
            eligibleEvents,
            6,
            async ({ event, eventName, start, end }) => {
                const result = await fetchEventStreams(apiBaseUrl, event);
                if (result.requested) {
                    counters.streamFilesFetched++;
                } else {
                    counters.missingLinks++;
                }
                if (!result.records.length) {
                    counters.streamFilesFailed++;
                    console.warn(`No stream records returned for ${eventName}.`);
                }
                counters.streamRecords += result.records.length;
                return { event, eventName, start, end, streams: result.records };
            }
        );

        let m3u = `#EXTM3U\n\n`;
        const epgChannels = [];
        const epgProgrammes = [];

        for (const { event, eventName, start, end, streams } of fetchedEvents) {
            const category = event.category || "Live Sports";
            const logo = event.eventLogo || "";
            const groupTitle = `${category}: ${eventName}`;
            const channelId = getChannelId(event, eventName);
            const streamNames = [];

            for (const stream of streams) {
                const streamUrl = getStreamUrl(stream);
                if (!streamUrl || /^https?:\/\/no\.link\/?$/i.test(streamUrl)) {
                    continue;
                }

                const formatted = formatStreamHeaders(stream, streamUrl);
                const streamName = stream.name || "Live Stream";
                const linkTag = stream.linkTag ? ` [${stream.linkTag}]` : "";
                const drmKey = stream.api || stream.drm || "";

                m3u +=
                    `#EXTINF:-1 tvg-id="${escapeM3U(channelId)}" ` +
                    `tvg-logo="${escapeM3U(logo)}" ` +
                    `group-title="${escapeM3U(groupTitle)}",` +
                    `${escapeM3U(streamName)}${escapeM3U(linkTag)}\n`;

                if (drmKey) {
                    m3u +=
                        `#KODIPROP:inputstream.adaptive.license_type=clearkey\n` +
                        `#KODIPROP:inputstream.adaptive.license_key=${drmKey}\n`;
                }

                if (formatted.headers) {
                    m3u +=
                        `#KODIPROP:inputstream.adaptive.stream_headers=${formatted.headers}\n`;
                }

                m3u += `${formatted.url}\n\n`;
                counters.generatedStreams++;
                streamNames.push(`${streamName}${linkTag}`.trim());
            }

            if (streamNames.length) {
                const xmlChannelId = escapeXml(channelId);
                const xmlEventName = escapeXml(eventName);
                const xmlCategory = escapeXml(category);

                epgChannels.push(
                    `  <channel id="${xmlChannelId}">\n` +
                    `    <display-name lang="en">${xmlEventName}</display-name>\n` +
                    (logo ? `    <icon src="${escapeXml(logo)}"/>\n` : "") +
                    `  </channel>`
                );

                epgProgrammes.push(
                    `  <programme start="${formatXmltvTime(start)}" stop="${formatXmltvTime(end)}" channel="${xmlChannelId}">\n` +
                    `    <title lang="en">${xmlEventName}</title>\n` +
                    `    <desc lang="en">${xmlCategory} live on LivXow. Streams: ${escapeXml(streamNames.join(", "))}.</desc>\n` +
                    `    <category lang="en">${xmlCategory}</category>\n` +
                    `  </programme>`
                );
            }
        }

        console.log("");
        console.log(`Eligible events with stream paths: ${eligibleEvents.length}`);
        console.log(`LivXow stream files fetched: ${counters.streamFilesFetched}`);
        console.log(`Stream records parsed: ${counters.streamRecords}`);
        console.log(`Events with no stream records: ${counters.streamFilesFailed}`);
        console.log(`Streams generated: ${counters.generatedStreams}`);

        if (counters.generatedStreams === 0) {
            console.warn(
                "No live stream URLs were generated; writing an empty playlist."
            );
        }

        const epg =
            `<?xml version="1.0" encoding="UTF-8"?>\n` +
            `<tv generator-info-name="livxow">\n` +
            epgChannels.join("\n") + (epgChannels.length ? "\n" : "") +
            epgProgrammes.join("\n") + (epgProgrammes.length ? "\n" : "") +
            `</tv>\n`;

        fs.writeFileSync("playlist.m3u", m3u, "utf8");
        fs.writeFileSync("epg.xml", epg, "utf8");

        console.log("");
        console.log("================================");
        console.log("Playlist successfully generated");
        console.log("================================");
        console.log(`Total API events: ${counters.totalEvents}`);
        console.log(`Invalid API items skipped: ${counters.invalidItems}`);
        console.log(`Hidden events skipped: ${counters.hiddenEvents}`);
        console.log(`Invalid events skipped: ${counters.invalidEvents}`);
        console.log(`Expired events removed: ${counters.expiredEvents}`);
        console.log(`Upcoming events skipped: ${counters.futureEvents}`);
        console.log(`Events missing stream paths: ${counters.missingLinks}`);
        console.log(`Streams generated: ${counters.generatedStreams}`);
        console.log(`Generated at: ${now.toISOString()}`);
        console.log(`EPG channels: ${epgChannels.length}`);
        console.log("Output: playlist.m3u, epg.xml");
        console.log("================================");
    } catch (error) {
        console.error("");
        console.error("ERROR: Failed to generate M3U playlist.");
        console.error(error);
        console.error("");
        process.exit(1);
    }
}

generateM3U();
