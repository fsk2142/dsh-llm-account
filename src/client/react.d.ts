/**
 * 宿主运行时通过模块加载器 `require` 提供的 React 最小类型声明。
 *
 * 本包不随 bundle 打包 React（见 `tsdown.config.ts` 的 `CLIENT_EXTERNALS`），因此只为实际用到的
 * 稳定标准 API 编写窄化声明。本文件保持无顶层 import/export，使其作为全局模块声明生效。
 */
declare module "react" {
  /** 元素类型：`createElement` 的返回形状（测试里按它遍历树）。 */
  export interface ReactElement {
    readonly type: unknown;
    readonly props: Record<string, unknown>;
    readonly key: string | null;
  }

  /** 可渲染的子节点。 */
  export type ReactNode = ReactElement | string | number | boolean | null | undefined | readonly ReactNode[];

  /** 函数组件。 */
  export type ComponentType<Properties = Record<string, unknown>> = (
    properties: Properties,
  ) => ReactElement | null;

  /** 创建元素。子节点按位置传入（第三个参数起）。 */
  export function createElement(
    type: unknown,
    properties?: object | null,
    ...children: readonly ReactNode[]
  ): ReactElement;

  /** 不产生额外 DOM 节点的组合片段。 */
  export const Fragment: ComponentType<{ children?: ReactNode }>;

  /** 组件状态。 */
  export function useState<State>(
    initial: State | (() => State),
  ): [State, (next: State | ((previous: State) => State)) => void];

  /** 副作用；返回的清理函数在依赖变化或卸载时调用。 */
  export function useEffect(effect: () => void | (() => void), dependencies?: readonly unknown[]): void;

  /** 跨渲染稳定的可变容器；`.current` 可在渲染间读写，不触发重渲染。 */
  export interface MutableRefObject<Value> {
    current: Value;
  }

  /** 创建可变引用（`useRef(false)` / `useRef(0)` 这类用法）。 */
  export function useRef<Value>(initial: Value): MutableRefObject<Value>;

  /**
   * 类组件基类（错误边界只能用类组件写，React 没有函数式等价物）。
   *
   * 只声明本项目用到的那一小块：`props` / `state` / `setState` / `render` /
   * `componentDidCatch` / 静态 `getDerivedStateFromError`。真实 React 的 `Component`
   * 是这些成员的超集。
   */
  export class Component<Props = Record<string, unknown>, State = Record<string, unknown>> {
    props: Props;
    state: State;
    constructor(props: Props);
    /** 合并式更新（错误边界的「重试」用它把 `failure` 清成 `undefined`）。 */
    setState(next: Partial<State> | ((previous: State) => Partial<State>)): void;
    render(): ReactNode;
    componentDidCatch?(error: unknown, info?: unknown): void;
  }

  /** `componentDidCatch` 的第二参：React 给的组件栈。 */
  export interface ErrorInfo {
    /** 出错位置在组件树里的路径（React 提供；这里只用它打日志）。 */
    readonly componentStack?: string;
  }
}
