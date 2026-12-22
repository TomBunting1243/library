// JSON.parse keeps just the last value of a repeated decoded key. Each
// object member contributes one colon outside strings, even in nested data.
// Reject declarations that lost members before using them to claim a page.
function memberCount(json: string) {
    return json.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length - 1;
}

export function parseHubInput(json: string): unknown {
    const input: unknown = JSON.parse(json);
    return memberCount(json) === memberCount(JSON.stringify(input)) ? input : null;
}
