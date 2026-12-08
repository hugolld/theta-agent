class Theta < Formula
  desc "Science co-researcher agent for the pi coding agent harness"
  homepage "https://github.com/hugolld/theta-agent"
  url "https://registry.npmjs.org/theta-agent/-/theta-agent-0.8.0.tgz"
  sha256 "83317bee194c7f9acc2bc7ff508c9fb7e70e6e6259a413c356bb60e3de2f45c3"
  license "MIT"

  # Node >= 22.19.0 is theta-agent's engines floor (package.json). brew's
  # `node` formula supplies the runtime; the formula never vendors a Node
  # copy. A release sweep edits `url` and `sha256` together; the suite's
  # pins in test/homebrew-formula.test.mjs hold them in step with
  # package.json.
  depends_on "node"

  def install
    # A folder spec would symlink node_modules back into this disposable
    # staging tree and fetch no peers, so the formula installs a tarball
    # rather than a folder spec — the choice brew's own node.rb makes when
    # it installs npm from its cached download — packing the staged tree
    # first, then installing that tarball: a real tree whose peer
    # dependencies resolve from the registry,
    # @earendil-works/pi-coding-agent among them, which is what provides
    # `pi`. brew's std_npm_args global shape is deliberately not used: a
    # global install skips peer dependencies entirely, and the private
    # prefix is the point. The registry is pinned so the channel's inputs
    # come from the same home the release was published to, whatever a lab
    # mac's own npm config says. The private tree keeps the install out of
    # the linked brew bin, so nothing shadows a pi a user already manages
    # with npm.
    system Formula["node"].opt_bin/"npm", "pack",
      "--pack-destination", buildpath
    system Formula["node"].opt_bin/"npm", "install", "--prefix", libexec,
      "--registry=https://registry.npmjs.org", "--no-audit", "--no-fund",
      "--ignore-scripts", buildpath/"theta-agent-#{version}.tgz"

    # The launcher resolves the package root from its own location and
    # spawns `pi` by name (bin/theta.mjs), so the shim puts the private
    # tree's bin first on PATH for the theta process only, then execs node
    # on the launcher. `--dev` and $THETA_DEV_ROOT pass through untouched:
    # the launcher's out-of-band trust anchors are the product.
    (bin/"theta").write <<~EOS
      #!/bin/bash
      export PATH="#{libexec}/node_modules/.bin:#{Formula["node"].opt_bin}:$PATH"
      exec "#{Formula["node"].opt_bin}/node" "#{libexec}/node_modules/theta-agent/bin/theta.mjs" "$@"
    EOS
  end

  test do
    assert_match "theta — launch pi with the Theta package preloaded",
      shell_output("#{bin}/theta --help")
    assert_path_exists libexec/"node_modules/.bin/pi"
  end
end
