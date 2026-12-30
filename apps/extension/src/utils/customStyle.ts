
// 获取次色调 primaryColor = rgba(number,number,number,number)
export const calculate2Color = (primaryColor: string) => {
    const [r, g, b, a = 1] = primaryColor.match(/[\d\.]+/g)?.map((i: string) => Number(i)) || [];
    return `rgba(${r},${g},${b},${a * 0.8})`;
}

// primaryColor = rgba(number,number,number,number)
export const addCustomStyle = (primaryColor: string, styleKey?: string) => {
    const key = styleKey || 'as_cut'
    // 处理色调
    // eslint-disable-next-line no-useless-escape
    const isThemeWhite = /255, 255, 255/.test(primaryColor || '');
    const [r, g, b, a = 1] = primaryColor.match(/[\d\.]+/g)?.map((i: string) => Number(i)) || [];
    const hoverColor = `rgba(${r},${g},${b},${a * 0.75})`
    const disabledColor = `rgba(${r},${g},${b},${a * 0.5})`
    // 样式元素挂载
    const styleNode = document.createElement('style');
    const styleContent = isThemeWhite ? `
    .${key}-button.trigger-button {
        background: ${primaryColor} !important;
    }
    ` : `
    .${key}-checkbox.arco-checkbox-checked .arco-checkbox-mask {
        background: ${primaryColor} !important;
    }

    .arco-checkbox-checked .${key}-checkbox .arco-checkbox-mask {
        background: ${primaryColor} !important;
    }
      
    .${key}-button {
        background: ${primaryColor} !important;
    }
    
    .${key}-button:hover,
    .${key}-button:active {
        background: ${hoverColor} !important;
    }
    
    .${key}-button.arco-btn-disabled {
        background: ${disabledColor} !important;
    }
    
    .${key}-button.arco-btn-disabled:hover,
    .${key}-button.arco-btn-disabled:active {
        background: ${disabledColor} !important;
    }
    
    .${key}-text-button {
        color: ${primaryColor} !important;
        cursor: pointer;
    }

    .${key}-text-button.arco-btn-disabled {
        color: ${disabledColor} !important;
    }
    .${key}-text-button .arco-btn-disabled {
        color: ${disabledColor} !important;
    }
    
    .${key}-text-button:hover,
    .${key}-text-button:active {
        color: ${hoverColor} !important;
    }
     `;
    styleNode.appendChild(document.createTextNode(styleContent))
    document.head.appendChild(styleNode);

    return () => styleNode.remove();
}

