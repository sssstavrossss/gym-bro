using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>Additive. The day "Use my usual weights" was said while easing back in after a break; null when not.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261212090000_AddEaseOffOn")]
    public partial class AddEaseOffOn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(name: "ease_off_on", table: "profiles", type: "date", nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "ease_off_on", table: "profiles");
        }
    }
}
