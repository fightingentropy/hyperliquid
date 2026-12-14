import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import WalletPickerPanel from "../components/WalletPickerPanel";

export default function WalletLookupPage({ showWallets = false }) {
  const navigate = useNavigate();
  const [walletInput, setWalletInput] = useState("");

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${showWallets ? "Wallets" : "Explorer"} · Hyperliquid`;

    return () => {
      document.title = previousTitle;
    };
  }, [showWallets]);

  const handleWalletJump = (nextWalletAddress) => {
    navigate(`/wallets/${encodeURIComponent(nextWalletAddress)}`);
  };

  return (
    <div className="space-y-6">
      <WalletPickerPanel
        value={walletInput}
        onChange={setWalletInput}
        onSubmit={handleWalletJump}
        showWallets={showWallets}
      />

      <div className="rounded-sm border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
        {showWallets
          ? "Select a wallet to view its holdings or use + to save another address in this browser."
          : "Paste an EVM address to view its holdings, positions and transactions."}{" "}
        Compare positioning and flows in{" "}
        <Link to="/tracked" className="text-foreground underline-offset-2 hover:underline">
          Tracked Wallets
        </Link>
        .
      </div>
    </div>
  );
}
