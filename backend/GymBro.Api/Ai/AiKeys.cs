using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;

namespace GymBro.Api.Ai;

/// <summary>
/// A connection's key: <c>gb_</c> and 256 random bits. Only its hash is stored. A plain SHA-256 is enough because
/// the key is random, not something a person chose.
/// </summary>
public static class AiKeys
{
    public const string Prefix = "gb_";

    public static string New() => Prefix + Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));

    public static string Hash(string key) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(key)));
}
