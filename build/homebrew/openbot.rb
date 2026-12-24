cask "openbot" do
  arch arm: "arm64", intel: "x64"

  # Update version and sha256 digests from the GitHub Release SHA256SUMS files.
  version "0.0.0"
  sha256 arm: "REPLACE_WITH_ARM64_DMG_SHA256",
         intel: "REPLACE_WITH_X64_DMG_SHA256"

  url "https://github.com/openbot-hub/openbot/releases/download/v#{version}/OpenBot-#{version}-#{arch}.dmg",
      verified: "github.com/openbot-hub/openbot/"
  name "OpenBot"
  desc "Local-first desktop workspace for AI agents and multi-agent workflows"
  homepage "https://github.com/openbot-hub/openbot"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: ">= :sonoma"

  app "OpenBot.app"

  zap trash: [
    "~/Library/Application Support/OpenBot",
    "~/Library/Caches/com.openbot.desktop",
    "~/Library/Logs/OpenBot",
    "~/Library/Preferences/com.openbot.desktop.plist",
    "~/Library/Saved Application State/com.openbot.desktop.savedState",
  ]
end
