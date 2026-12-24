export declare class AstParser {
    private static bindingsCache;
    private static readonly MAX_CACHE_SIZE;
    static clearCaches(): void;
    static extractStateBindings(scriptContent: string): string[];
    private static collectTopLevelBindings;
    /** Skip a `= default` following a pattern element, if present. */
    private static skipDefault;
    /**
     * Skip a declarator initializer: consume until a top-level `,` (the next
     * declarator), a `;`, or a newline followed by a statement keyword —
     * the pragmatic automatic-semicolon boundary for authored component code.
     */
    private static skipInitializer;
    /** Whether `{code}` is code this page can run, rather than literal text. */
    static isValidExpression(code: string): boolean;
}
