/**
 * TaskStatusIcon —— 下载任务状态对应的圆形图标。
 * 服务范围：TaskRow（components/tasks/TaskRow）；运行中显示旋转动画。
 */
import {
  CheckCircle2,
  CirclePause,
  Clock3,
  TriangleAlert,
} from 'lucide-react';
import type { DownloadTaskStatus } from '../../../services/tasks/downloadTasks';
import { Spin } from '../common/Spin';

export function TaskStatusIcon({ status }: { status: DownloadTaskStatus }) {
  if (status === 'running') {
    return <Spin size={18} />;
  }
  if (status === 'completed') {
    return <CheckCircle2 size={18} />;
  }
  if (status === 'failed') {
    return <TriangleAlert size={18} />;
  }
  if (status === 'paused') {
    return <CirclePause size={18} />;
  }
  return <Clock3 size={18} />;
}
