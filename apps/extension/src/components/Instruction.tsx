// 插件帮助文档（飞书 wiki），在 Options 页以 iframe 内嵌。
// src 不传时默认打开插件使用（帮助）文档；「下载完整视频」等文档传各自链接复用。
export const MAIN_INSTRUCTION_URL =
  'https://my.feishu.cn/wiki/GznUwlKBPixDyMkvgGScUjHGnud';

// 「完整视频下载」介绍文档：插件内入口直接新标签页打开，Options 页同地址内嵌。
export const DOWNLOAD_WHOLE_INSTRUCTION_URL =
  'https://my.feishu.cn/wiki/NP7Zwyi7MiXY9ckQNwuckfR5nke';

interface IProps {
  type?: 'main' | 'desktop_instruction';
}

const instructionMap = {
  main: MAIN_INSTRUCTION_URL,
  desktop_instruction: DOWNLOAD_WHOLE_INSTRUCTION_URL,
};

function Instruction(props: IProps) {
  return (
    <div style={{ height: 'calc(100% - 48px)' }}>
      <iframe
        title={props?.type || 'main'}
        src={instructionMap[props?.type || 'main'] || MAIN_INSTRUCTION_URL}
        style={{ width: '100%', height: '100%', border: 'none' }}
      />
    </div>
  );
}

export default Instruction;
