import { HistoryItem } from ".";

const as_cut_history_key = 'as_cut_history_key';

export const getLocalHistory = () => {
    const list: HistoryItem[] = JSON.parse(localStorage.getItem(as_cut_history_key) || '[]');
    return list;
};

export const addLocalHistoryItem = (item: HistoryItem) => {
    if (item) {
        const list = getLocalHistory();
        if (list?.[0]?.key !== item.key) {
            list.unshift(item);
            localStorage.setItem(as_cut_history_key, JSON.stringify(list));
        }
    }
};

export const deleteLocalHistoryItem = (item: HistoryItem) => {
    if (item) {
        const list = getLocalHistory();
        localStorage.setItem(
            as_cut_history_key,
            JSON.stringify(list.filter((i) => i.key !== item.key))
        );
    }
};

export const deleteLocalHistoryAll = () => {
    localStorage.setItem(as_cut_history_key, JSON.stringify([]));
};
