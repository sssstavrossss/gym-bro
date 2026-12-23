using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>The icon a person picked for their own food or recipe. Null goes by the name.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261228090000_AddIcons")]
    public partial class AddIcons : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(name: "icon", table: "foods", type: "text", nullable: true);
            migrationBuilder.AddColumn<string>(name: "icon", table: "recipes", type: "text", nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "icon", table: "foods");
            migrationBuilder.DropColumn(name: "icon", table: "recipes");
        }
    }
}
