using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;

namespace GymBro.Api.Ai;

/// <summary>
/// The secrets of a connection: a prefix that says what each is for, and 256 random bits. Only the hash is stored.
/// A plain SHA-256 is enough because they are random, not something a person chose.
/// </summary>
public static class AiKeys
{
    /// <summary>Opens the tools: a key made by hand, or the short one an app gets by signing in.</summary>
    public const string Prefix = "gb_";

    /// <summary>Gets an app that signed in its next short key. It opens nothing itself.</summary>
    public const string RefreshPrefix = "gbr_";

    /// <summary>What the browser carries back to the app from the Allow page.</summary>
    public const string CodePrefix = "gbc_";

    private const int RandomBytes = 32;

    private static readonly int RandomLength = Base64Url.GetEncodedLength(RandomBytes);

    public static string New(string prefix = Prefix) => prefix + Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(RandomBytes));

    /// <summary>
    /// The refresh token that takes the place of <paramref name="old"/>. The same salt gives the same token, and nobody
    /// can work it out from an old token alone.
    /// </summary>
    public static string Next(string old, byte[] salt) =>
        RefreshPrefix + Base64Url.EncodeToString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(old), salt));

    public static byte[] NewSalt() => RandomNumberGenerator.GetBytes(RandomBytes);

    /// <summary>Whether it could be one of ours at all, so nothing else is worth looking up.</summary>
    public static bool Looks(string? secret, string prefix) =>
        secret is not null && secret.Length == prefix.Length + RandomLength && secret.StartsWith(prefix, StringComparison.Ordinal);

    public static string Hash(string secret) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(secret)));
}
