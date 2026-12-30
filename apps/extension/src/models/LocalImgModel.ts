import React, { useEffect, useState } from "react"
import { createContainer } from "unstated-next"

function useLocalImgModel() {
    const [userImgs, setUserImgs] = useState<any[]>([]);

    useEffect(() => {
        chrome.storage.local.get(['userImgs'], function (result) {
            setUserImgs(result.userImgs || []);
        });
    }, []);

    const handleSetUserImgs = (list: any, cb?: any) => {
        setUserImgs(list);
        chrome.storage.local.set({ userImgs: list }, () => {
            cb?.();
        });
    }

    return { userImgs, setUserImgs, handleSetUserImgs }
}

export const LocalImgModel = createContainer(useLocalImgModel)


