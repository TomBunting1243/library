declare const LIBRARY_BUILD: string;
export {mountDashboardView} from '../dashboard-views';

export {createYearView} from '../year-views';
export {chooseArt} from '../art-chooser';
export {createArtSources} from '../art-sources';
export {openCheckup} from '../checkup-view';
export {checkup, checkupNote} from '../checkup-model';
export const __build = LIBRARY_BUILD;

export {mountListened} from '../plays-widgets';

export {renderYearWrap} from '../year-wrap-view';

export {mountArticleBookUi, getMarginsIndex, disposeMarginsIndex} from '../article-book-ui';
