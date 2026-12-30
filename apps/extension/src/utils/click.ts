import { debounce } from "lodash";
import { useMemo } from "react";

// 长按｜短按，threshold区分长按短按的持续点击时间
export const useCostomClick = (
    shortClick?: (event?: any) => void,
    longClick?: (event?: any) => void,
    threshold?: number,
) => {
    const [handleStart, handleEnd] = useMemo(() => {
        let time: any;
        const onStart = (event?: any) => {
            event?.preventDefault?.();
            time = Number(new Date());
        };
        const onEnd = (event?: any) => {
            event?.preventDefault?.();
            const usedTime = Number(new Date()) - time;

            if (usedTime >= (threshold || 300)) {
                longClick?.(event);
            } else {
                shortClick?.(event);
            }
        };
        return [onStart, onEnd];
    }, [longClick, shortClick, threshold]);

    return {
        handleMouseDown: handleStart,
        handleMouseUp: handleEnd,
        handleTouchStart: handleStart,
        handleTouchEnd: handleEnd,
    };
};

// 短时间内多次点击
export const useFrequentClick = (
    finalClick: (
        times: number, // 总共点击次数
        event?: any,
    ) => void,
    everyClick?: (
        times: number, // 第几次点击
        event?: any,
    ) => void,
    threshold?: number,
) => {
    const handleInteraction = useMemo(() => {
        let times = 0; // 第几次点击

        const deHandle = debounce((e: any) => {
            const temp = times;
            times = 0;
            finalClick(temp, e);
        }, threshold || 300);

        return (e: any) => {
            e?.preventDefault?.();
            times++;
            everyClick?.(times, e);
            deHandle(e);
        };
    }, [finalClick, everyClick, threshold]);

    return {
        handleClick: handleInteraction,
        handleTouchStart: handleInteraction,
    };
};
