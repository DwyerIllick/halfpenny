/** "4:35 PM" for a time in ms. */
export function clock(ms) {
    return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
