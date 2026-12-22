


export type StatusTone = 'green' | 'blue' | 'orange' | 'purple' | 'red' | 'muted';
export function statusToneOf(status: string): StatusTone {
    if (/^(?:Completed|Complete|Watched|Done|Watching|Rewatching|Reading|Rereading|Playing|Replaying|In Progress|Rewatch|Active)$/iu.test(status)) return 'green';
    if (/^Queue$/iu.test(status)) return 'blue';
    if (/^(?:Backlog|Wishlist|Planning|Upcoming|Someday|Lapsed)$/iu.test(status)) return 'orange';
    if (/^Index$/iu.test(status)) return 'purple';
    if (/^(?:Abandoned|Dropped|DNF|Failed)$/iu.test(status)) return 'red';


    if (/^Requested$/iu.test(status)) return 'orange';
    if (/^Downloading$/iu.test(status)) return 'blue';
    if (/^Downloaded$/iu.test(status)) return 'green';
    return 'muted';
}
