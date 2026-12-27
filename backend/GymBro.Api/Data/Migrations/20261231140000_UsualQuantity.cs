using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>The amount a food without a size of its own opens at. Empty until the next import or <c>--fill-usual-amounts</c>.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231140000_UsualQuantity")]
    public partial class UsualQuantity : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "usual_quantity",
                table: "foods",
                type: "numeric(8,2)",
                precision: 8,
                scale: 2,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "usual_quantity", table: "foods");
        }
    }
}
