import { Dropdown, Menu } from '@arco-design/web-react';
import { IconHeart } from '@arco-design/web-react/icon';
import { getRandom } from '../utils/common';

export const MyTips = (props: any) => {
  return (
    <Dropdown
      droplist={
        <Menu>
          <Menu.Item key="1">
            <a
              href="https://space.bilibili.com/5637882"
              target="_blank"
              rel="noreferrer"
            >
              欢迎过来关注我，爱你哦😘
            </a>
          </Menu.Item>
          <Menu.Item key="2">
            <a
              href="https://space.bilibili.com/5637882"
              target="_blank"
              rel="noreferrer"
            >
              欢迎反馈bug~~，私信我🥰
            </a>
          </Menu.Item>
          <Menu.Item key="3">
            <a
              href="https://space.bilibili.com/5637882"
              target="_blank"
              rel="noreferrer"
            >
              关注我好不好麻，求求惹🥰
            </a>
          </Menu.Item>
          <Menu.Item
            key="4"
            onClick={() => {
              window.open(
                `https://space.bilibili.com/${getRandom([
                  '672346917',
                  '672328094',
                  '672353429',
                  '672342685',
                ])}`
              );
            }}
          >
            🦊🦝 🦀🐰🐮 🦌🐭 🐖🐕
          </Menu.Item>
        </Menu>
      }
    >
      <IconHeart style={{ cursor: 'pointer', strokeWidth: 5 }} {...props} />
    </Dropdown>
  );
};
