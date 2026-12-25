const fs = require('fs');
const path = require('path');
const CleanCSS = require('clean-css');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const TerserPlugin = require('terser-webpack-plugin');
const ESLintPlugin = require('eslint-webpack-plugin');

const isDev = process.env.NODE_ENV === 'development';

/**
 * Minimal replacement for html-webpack-plugin.
 * (html-webpack-plugin was removed: every version >= 5.3.2 is flagged, and its
 * dependency chain pretty-error -> renderkid -> css-select/htmlparser2 has no
 * fixed releases. This plugin reproduces the same output shape: <link> tags in
 * <head>, <script defer> tags at the end of <body>, relative asset paths.)
 */
class InjectHtmlPlugin {
  constructor({ template }) {
    this.template = template;
  }

  apply(compiler) {
    const { Compilation, sources: { RawSource } } = compiler.webpack;

    compiler.hooks.thisCompilation.tap('InjectHtmlPlugin', (compilation) => {
      compilation.hooks.processAssets.tap(
        {
          name: 'InjectHtmlPlugin',
          stage: Compilation.PROCESS_ASSETS_STAGE_REPORT,
        },
        (assets) => {
          const assetNames = Object.keys(assets);
          const jsTags = assetNames
            .filter((name) => name.endsWith('.bundle.js'))
            .map((name) => `<script defer src="${name}"></script>`)
            .join('');
          const cssTags = assetNames
            .filter((name) => name.endsWith('.bundle.css'))
            .map((name) => `<link href="${name}" rel="stylesheet">`)
            .join('');

          const html = fs
            .readFileSync(this.template, 'utf8')
            .replace('</head>', `${cssTags}</head>`)
            .replace('</body>', `${jsTags}</body>`);

          if (compilation.getAsset('index.html')) {
            compilation.updateAsset('index.html', new RawSource(html));
          } else {
            compilation.emitAsset('index.html', new RawSource(html));
          }
        },
      );
    });
  }
}

/**
 * Minimal replacement for css-minimizer-webpack-plugin.
 * (css-minimizer-webpack-plugin was removed: every version >= 6.0.0 is flagged
 * through cssnano, and its svgo chain has no fixed releases. CSS is minified
 * here with clean-css, which has no advisories.)
 */
class MinimizeCssPlugin {
  apply(compiler) {
    if (isDev) {
      return;
    }

    const { Compilation, sources: { RawSource } } = compiler.webpack;

    compiler.hooks.thisCompilation.tap('MinimizeCssPlugin', (compilation) => {
      compilation.hooks.processAssets.tap(
        {
          name: 'MinimizeCssPlugin',
          stage: Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE,
        },
        (assets) => {
          for (const name of Object.keys(assets)) {
            if (!name.endsWith('.css')) {
              continue;
            }

            const result = new CleanCSS({ level: 2 }).minify(assets[name].source().toString());

            if (result.errors && result.errors.length) {
              compilation.errors.push(new Error(`[MinimizeCssPlugin] ${name}: ${result.errors.join(', ')}`));
              continue;
            }
            // clean-css warns for every remote @import it does not inline (it needs a
            // fetch callback for that). The @import statements are kept in the output
            // as-is, which is exactly what we want for the Google Fonts imports, so
            // that informational message is filtered out; everything else is reported.
            const warnings = (result.warnings || []).filter((w) => !/Skipping remote @import/.test(w));
            if (warnings.length) {
              compilation.warnings.push(new Error(`[MinimizeCssPlugin] ${name}: ${warnings.join(', ')}`));
            }

            compilation.updateAsset(name, new RawSource(result.styles));
          }
        },
      );
    });
  }
}

module.exports = {
  mode: isDev ? 'development' : 'production',
  devtool: isDev ? 'source-map' : false,
  target: isDev ? 'web' : 'browserslist',
  stats: {
    children: true,
  },
  entry: {
    app: ['./src/index.ts'],
  },
  output: {
    filename: '[name].[contenthash].bundle.js',
    path: path.resolve(__dirname, 'dist'),
    assetModuleFilename: 'assets/[hash][ext][query]',
    // built-in replacement for the deprecated clean-webpack-plugin
    clean: true,
  },
  optimization: {
    minimize: !isDev,
    minimizer: [new TerserPlugin()],
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  plugins: [
    new CopyWebpackPlugin({
      patterns: [
        {
          from: path.resolve(__dirname, 'src/assets/static/'),
          to: path.resolve(__dirname, 'dist/static/'),
          noErrorOnMissing: true,
        },
      ],
    }),
    new ESLintPlugin({
      extensions: ['ts', 'js'],
      exclude: [`/node_modules/`, `/bower_components/`],
    }),
    new MiniCssExtractPlugin({
      filename: '[name].[contenthash].bundle.css',
    }),
    new InjectHtmlPlugin({
      template: path.resolve(__dirname, 'src/index.html'),
    }),
    new MinimizeCssPlugin(),
  ],
  module: {
    rules: [
      {
        test: /.s?css$/,
        use: [MiniCssExtractPlugin.loader, 'css-loader', 'sass-loader'],
      },
      {
        test: /\.(js|jsx|tsx|ts)$/,
        exclude: /(node_modules|bower_components)/,
        use: ['ts-loader'],
      },
      {
        test: /\.(png|jpe?g|gif|svg|eot|ttf|woff|woff2)$/i,
        type: 'asset/resource',
      },
    ],
  },
  devServer: {
    open: true,
    port: 8000,
    hot: true,
    static: {
      directory: path.join(__dirname, 'src'),
      watch: true,
    },
  },
};
