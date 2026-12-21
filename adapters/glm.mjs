// GLM: 전용 CLI 없이 OpenCode의 Z.ai 코딩 플랜 프로바이더로 호출한다.
import { makeOpencode } from './opencode.mjs';
export default makeOpencode({ name: 'glm', label: 'GLM', defaultModel: 'latest:zai-coding-plan/glm-', authMatch: /z\.ai|zai/i });
