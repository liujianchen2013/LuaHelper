// The standalone DAP host redirects VS Code notifications to the debug console.
exports.window = {
    showErrorMessage: console.error, showWarningMessage: console.error,
    showInformationMessage: console.error,
    createOutputChannel: () => ({appendLine(line) {
        if (process.env.LUAHELPER_DEBUG_LOG) console.error(line);
    }})
};
