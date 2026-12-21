// GLM: 전용 CLI 없이 OpenCode의 Z.ai 코딩 플랜 프로바이더로 호출한다.
// 로그인도 코딩 플랜만 인정한다. 일반 Z.AI 키로는 이 프로바이더를 부를 수 없다.
import { makeOpencode } from './opencode.mjs';
export default makeOpencode({ name: 'glm', label: 'GLM', defaultModel: 'latest:zai-coding-plan/glm-', authMatch: /z\.ai coding plan|zai-coding-plan/i });
