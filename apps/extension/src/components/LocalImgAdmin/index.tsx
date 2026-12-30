import { useState } from 'react';
import {
  Drawer,
  Input,
  Radio,
  Space,
  Tabs,
  Image,
  Upload,
  Empty,
  Message,
} from '@arco-design/web-react';
import { Button } from '@arco-design/web-react';
import {
  IconAttachment,
  IconDelete,
  IconUpload,
} from '@arco-design/web-react/icon';
import { uniq } from 'lodash';
import {
  CustomThemes,
  ThemeConfig,
} from '../../pages/Content/modules/partdown/config';
import { LocalImgModel } from '../../models/LocalImgModel';
import './index.css';

const TabPane = Tabs.TabPane;
const localImgs = {
  icons: Object.values(ThemeConfig).map((item) => item.fanIcon),
  imgs: Object.values(ThemeConfig)
    .map((item) => item.QIcon.map((i) => i.src))
    .flat(),
  other: uniq(
    CustomThemes.map((i) => i.list)
      .flat()
      .map((i) => [
        i.theme.fanIcon,
        i.theme.mainImg.src,
        i.theme.background.src,
      ])
      .flat()
      .filter(Boolean)
  ),
};

interface IProps {
  value?: any;
  onChange?: (value: any) => void;
  onUserImgsChange?: () => void;
}

const LocalImgAdmin = (props: IProps) => {
  const { value, onChange, onUserImgsChange } = props;
  const [visible, setVisible] = useState(false);

  const { userImgs, handleSetUserImgs } = LocalImgModel.useContainer();

  return (
    <div>
      <Space>
        <Input
          value={value}
          onChange={(v) => onChange?.(v)}
          style={{ width: 320 }}
          placeholder="在线图片资源链接、插件本地图库标识(自动)"
          allowClear
        />
        <Button
          icon={<IconAttachment />}
          onClick={() => {
            setVisible(true);
          }}
        >
          本地图片
        </Button>
      </Space>

      <Drawer
        width={1000}
        title={null}
        visible={visible}
        footer={null}
        placement="left"
        className={'img-admin-drawer'}
        onOk={() => {
          setVisible(false);
        }}
        onCancel={() => {
          setVisible(false);
        }}
      >
        <Radio.Group
          style={{ width: '100%' }}
          value={value}
          onChange={(v) => onChange?.(v)}
        >
          <Tabs key="card">
            <TabPane key="icons" title="默认图标" style={{ marginTop: -12 }}>
              {localImgs.icons.map((imgSrc) => (
                <Radio key={imgSrc} value={imgSrc}>
                  {({ checked }: any) => {
                    return (
                      <Space
                        align="start"
                        className={`custom-radio-card ${
                          checked ? 'custom-radio-card-checked' : ''
                        }`}
                      >
                        <div className="custom-radio-card-mask">
                          <div className="custom-radio-card-mask-dot"></div>
                        </div>
                        <div>
                          <Image
                            preview={false}
                            height={150}
                            src={imgSrc}
                            alt={'icon'}
                          />
                        </div>
                      </Space>
                    );
                  }}
                </Radio>
              ))}
            </TabPane>
            <TabPane key="2" title="默认主图" style={{ marginTop: -12 }}>
              {localImgs.imgs.map((imgSrc) => (
                <Radio key={imgSrc} value={imgSrc}>
                  {({ checked }: any) => {
                    return (
                      <Space
                        align="start"
                        className={`custom-radio-card ${
                          checked ? 'custom-radio-card-checked' : ''
                        }`}
                      >
                        <div className="custom-radio-card-mask">
                          <div className="custom-radio-card-mask-dot"></div>
                        </div>
                        <div>
                          <Image
                            preview={false}
                            height={150}
                            src={imgSrc}
                            alt={'icon'}
                          />
                        </div>
                      </Space>
                    );
                  }}
                </Radio>
              ))}
            </TabPane>
            <TabPane key="3" title="默认其他" style={{ marginTop: -12 }}>
              {localImgs.other.map((imgSrc) => (
                <Radio key={imgSrc} value={imgSrc}>
                  {({ checked }: any) => {
                    return (
                      <Space
                        align="start"
                        className={`custom-radio-card ${
                          checked ? 'custom-radio-card-checked' : ''
                        }`}
                      >
                        <div className="custom-radio-card-mask">
                          <div className="custom-radio-card-mask-dot"></div>
                        </div>
                        <div>
                          <Image
                            preview={false}
                            height={150}
                            src={imgSrc}
                            alt={'icon'}
                          />
                        </div>
                      </Space>
                    );
                  }}
                </Radio>
              ))}
            </TabPane>
            <TabPane
              key="4"
              title="用户本地图库"
              style={{ position: 'relative' }}
            >
              <div
                style={{
                  width: '100%',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div>tips：本地导入图片限制1MB大小</div>
                <Space>
                  <Button
                    onClick={() => window.open('https://tinypng.com/')}
                    style={{ marginRight: 8 }}
                  >
                    图片压缩网站推荐
                  </Button>
                  <Upload
                    action="/"
                    accept="image/*"
                    beforeUpload={(file, filesList) => {
                      if (!file.name) {
                        Message.warning('文件名不能为空');
                        return false;
                      }
                      if (file.size / 1024 / 1024 > 1) {
                        Message.warning('本地导入图片限制1MB大小');
                        return false;
                      }
                      const imgFile = new FileReader();
                      imgFile.onload = function () {
                        const imgData = this.result; //base64数据
                        const index = userImgs.findIndex(
                          (i) => i.name === file.name
                        );
                        if (index >= 0) {
                          Message.warning('不允许导入同名文件');
                        } else {
                          const list = [
                            ...userImgs,
                            { name: file.name, src: imgData },
                          ];
                          handleSetUserImgs(list, onUserImgsChange);
                        }
                      };
                      imgFile.onerror = () => {
                        Message.warning(`${file.name}导入出错`);
                      };
                      imgFile.readAsDataURL(file);
                      return false;
                    }}
                  >
                    <Button icon={<IconUpload />} type="primary">
                      导入
                    </Button>
                  </Upload>
                </Space>
              </div>
              {userImgs.length ? (
                userImgs.map(({ name, src }) => (
                  <Radio key={name} value={name}>
                    {({ checked }: any) => {
                      return (
                        <Space
                          align="start"
                          className={`custom-radio-card ${
                            checked ? 'custom-radio-card-checked' : ''
                          }`}
                        >
                          <div className="custom-radio-card-mask">
                            <div className="custom-radio-card-mask-dot"></div>
                          </div>
                          <div style={{ position: 'relative' }}>
                            <div className="custom-radio-card-title">
                              {name}
                            </div>
                            <Button
                              icon={<IconDelete />}
                              type="text"
                              size="small"
                              style={{
                                position: 'absolute',
                                zIndex: 5,
                                right: -8,
                                top: -4,
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                const list = userImgs.filter(
                                  (i) => i.name !== name
                                );
                                handleSetUserImgs(list, onUserImgsChange);
                              }}
                            />
                            <Image
                              preview={false}
                              height={150}
                              src={src}
                              alt={'icon'}
                            />
                          </div>
                        </Space>
                      );
                    }}
                  </Radio>
                ))
              ) : (
                <Empty description="请先导入本地图片,图片大小限制为1M" />
              )}
            </TabPane>
          </Tabs>
        </Radio.Group>
      </Drawer>
    </div>
  );
};

export default LocalImgAdmin;
