import { Tooltip } from '@arco-design/web-react';
import { getRandom } from './utils/common';

export const isDev = process.env.NODE_ENV === 'development';

export const spaceBetweenStyle = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
};

// 仅维护 Manifest V3，统一使用 chrome.runtime.getURL
const extensionGetURL = chrome.runtime.getURL;
export const icon_jellyfish = extensionGetURL('./public/assets/jellyfish.png');
export const q_img_ava = extensionGetURL('./public/assets/ava.png');

const ErrMsgs: { match: RegExp; msg: string }[] = [];

// const defaultErrMsg =
//   '下载片段完整性受损, 请稍等数分钟再刷新页面重试\n期间可尝试前往其他页面下载视频不冲突';

export const judgeErrMsg = (originMsg: string) => {
  return (
    ErrMsgs.find((item) => item.match.test(originMsg || ''))?.msg || originMsg
  );
};

export const reloadPlugin = () => {
  try {
    chrome.runtime.sendMessage({ type: 'reload' }, (res) => {
      res === 'reload-done' && setTimeout(() => window.location.reload(), 612);
    });
  } catch (e: any) {
    if (/Extension context invalidated/.test(e?.toString?.() || `${e}`)) {
      window.location.reload();
    }
  }
};

export const reloadTrigger = (styleKey?: string) => (
  <Tooltip content={'点击有概率解决问题'}>
    <span
      onClick={() => reloadPlugin()}
      className={`${styleKey || 'as_cut'}-text-button`}
      style={{ marginLeft: 6 }}
    >
      重新加载插件
    </span>
  </Tooltip>
);

// 从插件内主题、本地创建主题、网络远程主题获取
// LocalThemes = []
// NetWorkThemes = []
export const pickTheme = async (themeKey?: string) => {
  return new Promise((resolve, reject) => {
    chrome.storage.sync.get(
      ['LocalThemes', 'NetWorkThemes'],
      function (result) {
        const { LocalThemes = [], NetWorkThemes = [] } = result || {};
        const list = [
          ...InnerThemes,
          ...CustomThemes.map((i) => i.list).flat(),
          ...LocalThemes,
          ...NetWorkThemes,
        ];

        const target = themeKey
          ? list.find((item) => item.key === themeKey) || getRandom(list)
          : getRandom(list);
        resolve(target);
      }
    );
  });
};

export const ThemeConfig = {
  ava: {
    key: 'ava',
    label: '向晚',
    primaryColor: 'rgba(141,129,218,1)', // || 'rgba(25,129,218,1)',
    SecondaryColor: 'rgba(184,166,217,1)', // || 'rgba(180,173,230,1)',
    fanIcon: extensionGetURL('./public/assets/jellyfish.png'),
    QIcon: [
      {
        key: 'ava_0',
        src: extensionGetURL('./public/assets/ava_0.png'),
        style: {
          position: 'absolute',
          width: 300,
          bottom: -17,
          right: -25,
        },
      },
      {
        key: 'ava_1',
        src: extensionGetURL('./public/assets/ava_1.png'),
        style: {
          position: 'absolute',
          width: 420,
          bottom: -4,
          right: -40,
          clipPath:
            'polygon(0 0, 100% 0, 100% 100%, 44% 100%, 39% 98.5%, 29% 98.5%, 22% 100%, 0 100%)',
        },
      },
      {
        key: 'ava_2',
        src: extensionGetURL('./public/assets/ava_2.png'),
        style: {
          position: 'absolute',
          zIndex: 5,
          width: 250,
          bottom: -20,
          right: 25,
        },
      },
      {
        key: 'ava_3',
        src: extensionGetURL('./public/assets/ava_3.png'),
        style: {
          position: 'absolute',
          width: 170,
          bottom: -25,
          right: 25,
        },
      },
    ],
  },
  diana: {
    key: 'diana',
    label: '嘉然',
    primaryColor: 'rgba(231,153,176,1)',
    SecondaryColor: 'rgba(228,187,199,1)',
    fanIcon: extensionGetURL('./public/assets/jiaxintang.png'),
    QIcon: [
      {
        key: 'diana_1',
        src: extensionGetURL('./public/assets/diana_1.png'),
        style: {
          position: 'absolute',
          width: 225,
          bottom: -15,
          right: 30,
        },
      },
      {
        key: 'diana_2',
        src: extensionGetURL('./public/assets/diana_2.png'),
        style: {
          position: 'absolute',
          width: 240,
          bottom: -15,
          right: 0,
        },
      },
      {
        key: 'diana_3',
        src: extensionGetURL('./public/assets/diana_3.gif'),
        style: {
          position: 'absolute',
          width: 250,
          bottom: -20,
          right: -12,
        },
      },
      {
        key: 'diana_4',
        src: extensionGetURL('./public/assets/diana_4.png'),
        style: {
          position: 'absolute',
          width: 185,
          bottom: -15,
          right: 25,
        },
      },
    ],
  },
  bella: {
    key: 'bella',
    label: '贝拉',
    primaryColor: 'rgba(219,125,116,1)',
    SecondaryColor: 'rgba(243,162,154,1)',
    fanIcon: extensionGetURL('./public/assets/beijixing.png'),
    QIcon: [
      {
        key: 'bella_1',
        src: extensionGetURL('./public/assets/bella_1.png'),
        style: {
          position: 'absolute',
          width: 275,
          bottom: -20,
          right: 0,
        },
      },
      {
        key: 'bella_2',
        src: extensionGetURL('./public/assets/bella_2.png'),
        style: {
          position: 'absolute',
          width: 250,
          bottom: -20,
          right: 0,
        },
      },
    ],
  },
  eileen: {
    key: 'eileen',
    label: '乃琳',
    primaryColor: 'rgba(87,102,144,1)',
    SecondaryColor: 'rgba(118,135,183,1)',
    fanIcon: extensionGetURL('./public/assets/naiqilin.png'),
    QIcon: [
      {
        key: 'eileen_1',
        src: extensionGetURL('./public/assets/eileen_1.png'),
        style: {
          position: 'absolute',
          width: 320,
          bottom: -20,
          right: -20,
        },
      },
      {
        key: 'eileen_2',
        src: extensionGetURL('./public/assets/eileen_2.png'),
        style: {
          position: 'absolute',
          width: 350,
          bottom: -6,
          right: -30,
        },
      },
    ],
  },
  all: {
    key: 'all',
    label: '一起',
    primaryColor: 'rgba(204,152,59,1)',
    SecondaryColor: 'rgba(228,172,77,1)',
    fanIcon: extensionGetURL('./public/assets/yigehun.png'),
    QIcon: [
      {
        key: 'all_1',
        src: extensionGetURL('./public/assets/all_1.png'),
        style: {
          position: 'absolute',
          zIndex: 5,
          width: 350,
          bottom: -20,
          right: 0,
        },
      },
      {
        key: 'all_2',
        src: extensionGetURL('./public/assets/all_2.png'),
        style: {
          width: 370,
          bottom: -5,
          right: 3,
        },
        background: {
          src: extensionGetURL('./public/assets/all_3.png'),
          style: {
            zIndex: 1,
            objectFit: 'contain',
            opacity: 0.2,
          },
        },
      },
    ],
  },
};

export const InnerThemes = Object.entries(ThemeConfig)
  .map(([key, item]: any) => {
    const { QIcon, primaryColor, fanIcon } = item;
    return QIcon.map((i: any) => ({
      key: i.key,
      label: i.key,
      theme: {
        primaryColor,
        fanIcon,
        mainImg: {
          src: i.src,
          style: {
            zIndex: 5,
            opacity: 1,
            ...i.style,
          },
        },
        background: i.background,
      },
    }));
  })
  .flat();

export const CustomThemes = [
  {
    key: 'wuwa',
    label: '鸣潮',
    list: [
      {
        label: '弗洛洛1',
        key: 'fuluoluo_1',
        author: '',
        theme: {
          primaryColor: 'rgba(206, 82, 82, 1)',
          background: {
            src: extensionGetURL('./public/wuwa/fuluoluo_bg.png'),
            style: {
              zIndex: 1,
              objectFit: 'cover',
              opacity: 0.4,
            },
          },
          fanIcon: extensionGetURL('./public/wuwa/fuluoluo_logo.png'),
          mainImg: {
            src: extensionGetURL('./public/wuwa/fuluoluo_title.png'),
            style: {
              width: 200,
              bottom: -38,
              right: 24,
              zIndex: 5,
              opacity: 1,
            },
            opacityConfig: {
              type: 'gradient',
              direction: 'to bottom',
              startPosition: 85,
              endPosition: 100,
              startOpacity: 1,
              endOpacity: 0,
            },
          },
        },
      },
      {
        label: '弗洛洛2',
        key: 'fuluoluo_2',
        author: '',
        theme: {
          primaryColor: 'rgba(206, 82, 82, 1)',
          background: {
            src: extensionGetURL('./public/wuwa/fuluoluo_bg2.png'),
            style: {
              zIndex: 1,
              objectFit: 'cover',
              opacity: 0.32,
            },
          },
          fanIcon: extensionGetURL('./public/wuwa/fuluoluo_logo2.png'),
          mainImg: {
            src: extensionGetURL('./public/wuwa/fuluoluo_title2.png'),
            style: {
              width: 300,
              bottom: 0,
              right: 0,
              zIndex: 5,
              opacity: 1,
            },
          },
        },
      },
      {
        label: '洛可可1',
        key: 'luokeke_1',
        author: '',
        theme: {
          primaryColor: 'rgba(80, 111, 190, 1)',
          background: {
            src: extensionGetURL('./public/wuwa/luokeke_bg.png'),
            style: {
              objectFit: 'cover',
              opacity: 0.3,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL('./public/wuwa/luokeke_logo.webp'),
          mainImg: {
            src: extensionGetURL('./public/wuwa/luokeke_logo2.webp'),
            style: {
              bottom: 0,
              opacity: 1,
              right: 0,
              width: 200,
              zIndex: 5,
            },
          },
        },
      },
      {
        label: '洛可可2',
        key: 'luokeke_2',
        author: '',
        theme: {
          primaryColor: 'rgba(80, 111, 190, 1)',
          background: {
            src: extensionGetURL('./public/wuwa/luokeke_bg.png'),
            style: {
              objectFit: 'cover',
              opacity: 0.3,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL('./public/wuwa/luokeke_logo.webp'),
          mainImg: {
            src: extensionGetURL('./public/wuwa/luokeke_title.png'),
            style: {
              width: 195,
              bottom: -98,
              right: 0,
              zIndex: 5,
              opacity: 1,
            },
            opacityConfig: {
              type: 'gradient',
              direction: 'to bottom',
              startPosition: 65,
              endPosition: 74,
              startOpacity: 1,
              endOpacity: 0.4,
            },
          },
        },
      },
    ],
  },
  {
    key: 'user_theme', // 用户自定义保存下来的
    label: '用户纪念',
    list: [
      {
        _id: '63553bdb7e9871d825766a12',
        uuid: 'd17146c3-4bab-4056-868d-604280a07f9e',
        label: '大空水獭 贝拉主题 1',
        key: 'store_shared_as_cut_LdimKi_yARZfH3DpTxE5k',
        author: '贝盟主的小狐狸',
        theme: {
          background: {
            src: '',
            style: {
              objectFit: 'contain',
              opacity: 0.2,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL(
            './public/assets2/7535cdcec18e100f8a06ffa921bb72de.png'
          ),
          mainImg: {
            src: extensionGetURL(
              './public/assets2/c01098ab78f5b57079b8eddb53fce21c.png'
            ),
            style: {
              bottom: -57,
              opacity: 1,
              right: -49,
              width: 280,
              zIndex: 5,
            },
          },
          primaryColor: 'rgba(22, 86, 255, 0.71)',
        },
        status: 2,
        create_at: '2022-10-23 21:04:27',
        update_at: '2022-10-23 21:10:54',
      },
      {
        _id: '635554617e9871d825766ad0',
        uuid: '27788415-b0b4-4a6e-a6c5-b005ad19ce47',
        label: '大空水獭 贝拉主题 2',
        key: 'store_shared_as_cut_kmr0XErnLnRAkKq4D_MdS',
        author: '贝盟主的小狐狸',
        theme: {
          background: {
            src: '',
            style: {
              objectFit: 'contain',
              opacity: 0.2,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL(
            './public/assets2/77a0970da9efdeee6702ea4740362723.png'
          ),
          mainImg: {
            src: extensionGetURL(
              './public/assets2/7288dee312597bf388fd969e5f8d780b.png'
            ),
            style: {
              bottom: -5,
              opacity: 1,
              right: 0,
              width: 313,
              zIndex: 5,
            },
          },
          primaryColor: 'rgba(236, 92, 92, 0.47)',
        },
        status: 2,
        create_at: '2022-10-23 22:49:05',
        update_at: '2022-10-23 23:45:08',
      },
      {
        _id: '638b06147e9871d82577ec75',
        uuid: 'c2eb3a78-ec5a-4451-94f1-7c800107da33',
        label: '向晚~',
        key: 'store_shared_as_cut_qjTnGAoEjXnqnrRLXwZw7',
        author: '吾妻向晚',
        theme: {
          background: {
            src: extensionGetURL(
              './public/assets2/8a6b44aaa246bc9d19b09835a3d4b931.png'
            ),
            style: {
              objectFit: 'cover',
              opacity: 0.2,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL('./public/assets/jellyfish.png'),
          mainImg: {
            src: extensionGetURL(
              './public/assets2/bb0bf38c17b41e517db845daa44d7c01.png'
            ),
            style: {
              bottom: -200,
              opacity: 1,
              right: -230,
              width: 300,
              zIndex: 5,
            },
          },
          primaryColor: 'rgba(154, 200, 226, 1)',
        },
        status: 2,
        create_at: '2022-12-03 16:17:24',
        update_at: '2022-12-09 15:29:16',
      },
      {
        _id: '638e91a27e9871d8257806d4',
        uuid: 'd2b85902-48f4-4cce-8540-f15952b1f6fb',
        label: 'bilibili下载',
        key: 'store_shared_as_cut_EpNU74MouBZcyXGbid-me',
        author: 'B站名称：棺材仁',
        theme: {
          background: {
            src: extensionGetURL(
              './public/assets2/bb17aa7f3509143703e342f5e0962f14.jpeg'
            ),
            style: {
              objectFit: 'contain',
              opacity: 0.3,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL(
            './public/assets2/a24cd077b240b30e96da2e3fb8265ff3.png'
          ),
          mainImg: {
            src: extensionGetURL(
              './public/assets2/f167d26b48469a16d2019a1c55ea467d.gif'
            ),
            style: {
              bottom: -25,
              opacity: 1,
              right: 0,
              width: 240,
              zIndex: 5,
            },
          },
          primaryColor: 'rgba(255, 255, 255, 1)',
        },
        status: 2,
        create_at: '2022-12-06 08:49:38',
        update_at: '2022-12-09 15:29:14',
      },
      {
        _id: '6398596c7e9871d82578587e',
        uuid: 'f1d57526-dac2-407c-b5b0-22072b9f6d8c',
        label: '小晚向前走',
        key: 'store_shared_as_cut__VlIRVy5YmTHFv7bUwCoC',
        author: '粥粥的奇妙世界',
        theme: {
          background: {
            src: extensionGetURL(
              './public/assets2/38fc57c8313e689b2b555ad9ad7c6b4e.png'
            ),
            style: {
              objectFit: 'cover',
              opacity: 0.5,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL(
            './public/assets2/b4da49aff9092fa67d846651b76e945f.png'
          ),
          mainImg: {
            src: extensionGetURL(
              './public/assets2/19e763bae433ece97a4f5467599b3d8d.png'
            ),
            style: {
              bottom: -280,
              opacity: 1,
              right: -175,
              width: 300,
              zIndex: 5,
            },
          },
          primaryColor: 'rgba(48, 56, 103, 0.53)',
        },
        status: 2,
        create_at: '2022-12-13 18:52:28',
        update_at: '2022-12-14 21:05:07',
      },
      {
        _id: '63c584387e9871d8257a0fc3',
        uuid: 'f26b364f-0f2a-460d-9304-f7a0b40cbcfd',
        label: '弥希miki',
        key: 'store_shared_as_cut_A_2lvArkEozzBfGgI-O55',
        author: '翎羽',
        theme: {
          background: {
            src: extensionGetURL('./public/assets2/剪裁后人物3.png'),
            style: {
              objectFit: 'contain',
              opacity: 0.2,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL('./public/assets2/递心心.png'),
          mainImg: {
            src: extensionGetURL('./public/assets2/绿帽.png'),
            style: {
              bottom: 0,
              opacity: 1,
              right: 0,
              width: 150,
              zIndex: 5,
            },
          },
          primaryColor: 'rgba(191, 144, 240, 1)',
        },
        status: 2,
        create_at: '2023-01-17 01:07:04',
        update_at: '2023-01-30 00:24:24',
      },
      {
        _id: '63de7c097e9871d8257ae99b',
        uuid: '38c99ca6-e5b8-45c6-acae-3753e2d550b0',
        label: '嘉晚饭1',
        key: 'store_shared_as_cut_lwWc9XC7aHiD_tLGHhkDr',
        author: '第二阿卡丽',
        theme: {
          background: {
            src: 'https://i0.hdslb.com/bfs/album/4754e2d3ef37172090c18bd36238951c4ffe91dc.jpg@1295w.webp',
            style: {
              objectFit: 'contain',
              opacity: 0.2,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL('./public/assets/jiaxintang.png'),
          mainImg: {
            src: extensionGetURL(
              './public/assets2/2979ee40f93cc1c5495dd37432488fa1.png'
            ),
            style: {
              bottom: -12,
              opacity: 1,
              right: 0,
              width: 275,
              zIndex: 5,
            },
          },
          primaryColor: 'rgba(192, 73, 97, 1)',
        },
        status: 2,
        create_at: '2023-02-04 23:38:49',
        update_at: '2023-02-04 23:38:57',
      },
      {
        _id: '63de7dcd7e9871d8257aea0c',
        uuid: '38c99ca6-e5b8-45c6-acae-3753e2d550b0',
        label: '嘉晚饭2',
        key: 'store_shared_as_cut_7fTSj0viGPKple6KubMKZ',
        author: '第二阿卡丽',
        theme: {
          background: {
            src: 'https://i0.hdslb.com/bfs/album/4754e2d3ef37172090c18bd36238951c4ffe91dc.jpg@1295w.webp',
            style: {
              objectFit: 'contain',
              opacity: 0.2,
              zIndex: 1,
            },
          },
          fanIcon: extensionGetURL('./public/assets/yigehun.png'),
          mainImg: {
            src: extensionGetURL(
              './public/assets2/698aab656490694db8980e41d8ac1461.png'
            ),
            style: {
              bottom: -12,
              opacity: 1,
              right: 0,
              width: 275,
              zIndex: 5,
            },
          },
          primaryColor: 'rgba(192, 73, 129, 1)',
        },
        status: 2,
        create_at: '2023-02-04 23:46:21',
        update_at: '2023-02-04 23:46:27',
      },
    ],
  },
];

// export const themeColorMap = {
//   ava: '#9ac8e2',
//   bella: '#DB7D74',
//   diana: '#E799B0',
//   eileen: '#576690',
//   acao: '#b3b4a6', // 暂定随机调的一个
//   unknow: '#ada6a7',
// };
