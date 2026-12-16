# create-mirabase-plugin

Scaffolds a [Mirabase](https://mirabase.io) plugin: one file that registers a model provider and an MCP tool, with a
check command and a test.

The generator and `@mirabase/plugin-api` are not yet on npm. From the root of a
[Mirabase checkout](../../docs/develop.md#package-a-plugin) with dependencies installed, run

```sh
pnpm --filter @mirabase/plugin-api build
node templates/create-mirabase-plugin/index.mjs ../my-plugin --plugin-api "file:$PWD/packages/plugin-api"
cd ../my-plugin
npm install
npm run check   # mirabase-plugin check plugin.mjs --conformance
npm test
```

Keep the checkout in place while the project uses the local development dependency.
Then start a self-hosted Mirabase with `MIRABASE_PROVIDER_PLUGINS=/absolute/path/to/my-plugin/plugin.mjs`.

Options:

- `--name <plugin-name>`: the plugin's name and the prefix of its ids. Defaults to the directory's name.
- `--plugin-api <version or file:/path>`: the `@mirabase/plugin-api` dependency. Use `file:/absolute/path/to/packages/plugin-api`
  to work against a checkout of the Mirabase repository (run `pnpm --filter @mirabase/plugin-api build` there first).

The plugin interface is documented at <https://mirabase.io/developers/develop>.
