import { useState } from 'react';
import {
  Radio,
  InputNumber,
  Input,
  Modal,
  Message,
} from '@arco-design/web-react';
import { Form, Button } from '@arco-design/web-react';
import { nanoid } from 'nanoid';
import ColorSelect from '../ColorSelect';
import LocalImgAdmin from '../LocalImgAdmin';

const CustomThemeForm = (props: {
  initialValues?: any;
  onChange?: (values: any) => void;
  onUserImgsChange?: () => void;
  onSuccess?: () => void;
}) => {
  const { onChange, onSuccess, initialValues, onUserImgsChange } = props;
  const [values, setValues] = useState<any>();
  const [loading, setLoading] = useState(false);
  const [form] = Form.useForm();

  const handleSaveTheme = () => {
    form.validate((err, values) => {
      if (!err) {
        const uniq_id = 'as_cut_' + nanoid();
        const theme = {
          ...values,
          key: uniq_id,
          isUpload: false,
        };
        Modal.confirm({
          title: '创建自定义主题',
          content:
            'tips:本地主题只会在当前电脑生效, 希望大家可以多点分享好看的主题，充实主题库',
          onOk: () => {
            return new Promise((resolve, reject) => {
              setLoading(true);
              saveLocalThemes(theme, () => {
                setLoading(false);
                Message.success('创建成功，可返回基础配置中勾选生效');
                onSuccess?.();
                resolve('');
              });
            }).catch((e) => {
              throw e;
            });
          },
        });
      }
    });
  };

  const saveLocalThemes = (theme: any, cb: any) => {
    chrome.storage.sync.get(['LocalThemes'], function (result) {
      const { LocalThemes = [] } = result || {};
      const list = [...LocalThemes, theme];
      chrome.storage.sync.set({ LocalThemes: list }, cb);
    });
  };

  return (
    <Form
      form={form}
      style={{ maxWidth: 650 }}
      labelCol={{ span: 6 }}
      wrapperCol={{ span: 18 }}
      initialValues={initialValues}
      onValuesChange={(_, values) => {
        setValues(values);
        onChange?.(values);
      }}
    >
      <Form.Item
        label="主题名称"
        field="label"
        rules={[{ required: true, message: '主题名称不能为空' }]}
      >
        <Input placeholder="请输入主题名称" />
      </Form.Item>
      <Form.Item label="主色调" field="theme.primaryColor">
        <ColorSelect />
      </Form.Item>

      <Form.Item label="按钮图标" field="theme.fanIcon">
        <LocalImgAdmin onUserImgsChange={onUserImgsChange} />
      </Form.Item>
      <Form.Item label="标题主图">
        <Form.Item
          label="图源"
          field="theme.mainImg.src"
          style={{ marginTop: 32 }}
        >
          <LocalImgAdmin onUserImgsChange={onUserImgsChange} />
        </Form.Item>
        <Form.Item label="宽度(px)" field="theme.mainImg.style.width">
          <InputNumber step={1} precision={2} style={{ width: 150 }} />
        </Form.Item>
        <Form.Item label="距离下边界(px)" field="theme.mainImg.style.bottom">
          <InputNumber step={1} precision={2} style={{ width: 150 }} />
        </Form.Item>
        <Form.Item label="距离右边界(px)" field="theme.mainImg.style.right">
          <InputNumber step={1} precision={2} style={{ width: 150 }} />
        </Form.Item>
        <Form.Item label="层级" field="theme.mainImg.style.zIndex">
          <Radio.Group type="button">
            <Radio value={0}>底层</Radio>
            <Radio value={5}>顶层</Radio>
          </Radio.Group>
        </Form.Item>
        <Form.Item label="透明效果">
          <Form.Item label="类型" field="theme.mainImg.opacityConfig.type">
            <Radio.Group type="button">
              <Radio value="opacity">整体透明</Radio>
              <Radio value="gradient">渐变透明</Radio>
            </Radio.Group>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prevValues, curValues) => {
              return (
                prevValues?.theme?.mainImg?.opacityConfig?.type !==
                curValues?.theme?.mainImg?.opacityConfig?.type
              );
            }}
          >
            {(values) => {
              const type = values?.theme?.mainImg?.opacityConfig?.type;
              if (type === 'opacity') {
                return (
                  <Form.Item
                    label="不透明度"
                    field="theme.mainImg.style.opacity"
                  >
                    <InputNumber
                      min={0}
                      max={1}
                      step={0.1}
                      precision={2}
                      style={{ width: 150 }}
                    />
                  </Form.Item>
                );
              }
              if (type === 'gradient') {
                return (
                  <>
                    <Form.Item
                      label="方向"
                      field="theme.mainImg.opacityConfig.direction"
                    >
                      <Radio.Group type="button">
                        <Radio value="to bottom">从上到下</Radio>
                        <Radio value="to top">从下到上</Radio>
                        <Radio value="to right">从左到右</Radio>
                        <Radio value="to left">从右到左</Radio>
                      </Radio.Group>
                    </Form.Item>
                    <Form.Item
                      label="起始位置(%)"
                      field="theme.mainImg.opacityConfig.startPosition"
                    >
                      <InputNumber
                        min={0}
                        max={100}
                        step={1}
                        precision={2}
                        style={{ width: 150 }}
                      />
                    </Form.Item>
                    <Form.Item
                      label="结束位置(%)"
                      field="theme.mainImg.opacityConfig.endPosition"
                    >
                      <InputNumber
                        min={0}
                        max={100}
                        step={1}
                        precision={2}
                        style={{ width: 150 }}
                      />
                    </Form.Item>
                    <Form.Item
                      label="起始不透明度"
                      field="theme.mainImg.opacityConfig.startOpacity"
                    >
                      <InputNumber
                        min={0}
                        max={1}
                        step={0.1}
                        precision={2}
                        style={{ width: 150 }}
                      />
                    </Form.Item>
                    <Form.Item
                      label="结束不透明度"
                      field="theme.mainImg.opacityConfig.endOpacity"
                    >
                      <InputNumber
                        min={0}
                        max={1}
                        step={0.1}
                        precision={2}
                        style={{ width: 150 }}
                      />
                    </Form.Item>
                  </>
                );
              }
              return null;
            }}
          </Form.Item>
        </Form.Item>
      </Form.Item>
      <Form.Item label="背景图">
        <Form.Item
          label="图源"
          field="theme.background.src"
          style={{ marginTop: 32 }}
        >
          <LocalImgAdmin onUserImgsChange={onUserImgsChange} />
        </Form.Item>
        <Form.Item label="层级" field="theme.background.style.zIndex">
          <Radio.Group type="button">
            <Radio value={0}>底层</Radio>
            <Radio value={1}>顶层</Radio>
          </Radio.Group>
        </Form.Item>
        <Form.Item label="适配样式" field="theme.background.style.objectFit">
          <Radio.Group type="button">
            <Radio value="contain">适应</Radio>
            <Radio value="cover">覆盖</Radio>
            <Radio value="fill">填充</Radio>
          </Radio.Group>
        </Form.Item>
        <Form.Item label="透明效果">
          <Form.Item label="类型" field="theme.background.opacityConfig.type">
            <Radio.Group type="button">
              <Radio value="opacity">整体透明</Radio>
              <Radio value="gradient">渐变透明</Radio>
            </Radio.Group>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prevValues, curValues) => {
              return (
                prevValues?.theme?.background?.opacityConfig?.type !==
                curValues?.theme?.background?.opacityConfig?.type
              );
            }}
          >
            {(values) => {
              const type = values?.theme?.mainImg?.opacityConfig?.type;
              if (type === 'opacity') {
                return (
                  <Form.Item
                    label="不透明度"
                    field="theme.background.style.opacity"
                  >
                    <InputNumber
                      min={0}
                      max={1}
                      step={0.1}
                      precision={2}
                      style={{ width: 150 }}
                    />
                  </Form.Item>
                );
              }
              if (type === 'gradient') {
                return (
                  <>
                    <Form.Item
                      label="方向"
                      field="theme.background.opacityConfig.direction"
                    >
                      <Radio.Group type="button">
                        <Radio value="to bottom">从上到下</Radio>
                        <Radio value="to top">从下到上</Radio>
                        <Radio value="to right">从左到右</Radio>
                        <Radio value="to left">从右到左</Radio>
                      </Radio.Group>
                    </Form.Item>
                    <Form.Item
                      label="起始位置(%)"
                      field="theme.background.opacityConfig.startPosition"
                    >
                      <InputNumber
                        min={0}
                        max={100}
                        step={1}
                        precision={2}
                        style={{ width: 150 }}
                      />
                    </Form.Item>
                    <Form.Item
                      label="结束位置(%)"
                      field="theme.background.opacityConfig.endPosition"
                    >
                      <InputNumber
                        min={0}
                        max={100}
                        step={1}
                        precision={2}
                        style={{ width: 150 }}
                      />
                    </Form.Item>
                    <Form.Item
                      label="起始不透明度"
                      field="theme.background.opacityConfig.startOpacity"
                    >
                      <InputNumber
                        min={0}
                        max={1}
                        step={0.1}
                        precision={2}
                        style={{ width: 150 }}
                      />
                    </Form.Item>
                    <Form.Item
                      label="结束不透明度"
                      field="theme.background.opacityConfig.endOpacity"
                    >
                      <InputNumber
                        min={0}
                        max={1}
                        step={0.1}
                        precision={2}
                        style={{ width: 150 }}
                      />
                    </Form.Item>
                  </>
                );
              }
              return null;
            }}
          </Form.Item>
        </Form.Item>
      </Form.Item>
      <Form.Item label=" ">
        <Button
          type="primary"
          className={
            /255, 255, 255/.test(values?.theme?.primaryColor || '')
              ? undefined
              : 'as_cut-button'
          }
          onClick={handleSaveTheme}
        >
          保存
        </Button>
        <Button
          style={{ marginLeft: 16 }}
          onClick={() => {
            form.resetFields();
          }}
        >
          重置
        </Button>
      </Form.Item>
    </Form>
  );
};

export default CustomThemeForm;
